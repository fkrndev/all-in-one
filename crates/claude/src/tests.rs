use super::*;
use tokio::io::{DuplexStream, Lines, ReadHalf, WriteHalf, duplex, split};

fn updates(outs: &[Out]) -> Vec<Value> {
    outs.iter()
        .filter_map(|o| match o {
            Out::Event(Event::Update(params)) => Some(params["update"].clone()),
            _ => None,
        })
        .collect()
}

fn records(outs: &[Out]) -> Vec<Value> {
    outs.iter()
        .filter_map(|o| match o {
            Out::Record(update) => Some(update.clone()),
            _ => None,
        })
        .collect()
}

fn delta(text: &str) -> Value {
    json!({ "type": "stream_event", "parent_tool_use_id": null, "event": { "type": "content_block_delta", "delta": { "type": "text_delta", "text": text } } })
}

fn says(id: &str, parent: Option<&str>, content: Value) -> Value {
    json!({ "type": "assistant", "parent_tool_use_id": parent, "message": { "id": id, "content": content } })
}

fn result_of(tool: &str, content: &str, extra: Value) -> Value {
    json!({ "type": "user", "parent_tool_use_id": null, "tool_use_result": extra, "message": { "content": [{ "type": "tool_result", "tool_use_id": tool, "content": content }] } })
}

#[test]
fn streamed_text_shows_once_but_is_recorded_whole() {
    let mut t = Translator::new("s");
    let mut outs = t.feed(json!({ "type": "stream_event", "parent_tool_use_id": null, "event": { "type": "message_start", "message": { "id": "m1" } } }));
    outs.extend(t.feed(delta("Ha")));
    outs.extend(t.feed(delta("lo")));
    outs.extend(t.feed(says("m1", None, json!([{ "type": "text", "text": "Hello" }]))));
    let shown: Vec<_> = updates(&outs).iter().map(|u| u["content"]["text"].as_str().unwrap().to_owned()).collect();
    assert_eq!(shown, ["Ha", "lo"]);
    assert_eq!(records(&outs)[0]["content"]["text"], "Hello");
    // Without streaming, the complete message is shown.
    let outs = t.feed(says("m2", None, json!([{ "type": "text", "text": "Whole" }])));
    assert_eq!(updates(&outs)[0]["content"]["text"], "Whole");
}

#[test]
fn an_edit_becomes_a_diff_of_the_whole_file() {
    let mut t = Translator::new("s");
    let call = t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "Edit", "input": { "file_path": "D:\\a.js", "old_string": "1", "new_string": "2" } }])));
    assert_eq!((&updates(&call)[0]["kind"], &updates(&call)[0]["content"][0]["oldText"]), (&json!("edit"), &json!("1")));
    let done = updates(&t.feed(result_of("t1", "ok", json!({ "originalFile": "a = 1;\nb = 1;\n" }))));
    assert_eq!(done[0]["status"], "completed");
    assert_eq!(done[0]["content"][0]["newText"], "a = 2;\nb = 1;\n");
}

#[test]
fn background_commands_stay_open_until_notified() {
    let mut t = Translator::new("s");
    t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "npm run dev", "run_in_background": true } }])));
    let started = updates(&t.feed(result_of("t1", "running", json!({ "backgroundTaskId": "b1" }))));
    assert_eq!(started[0]["status"], "in_progress");
    assert_eq!(started[0]["_meta"]["cognition.ai/backgroundShellId"], "b1");
    let ended = updates(&t.feed(json!({ "type": "system", "subtype": "task_notification", "task_id": "b1", "status": "failed", "summary": "exit 1" })));
    assert_eq!((&ended[0]["toolCallId"], &ended[0]["_meta"]["terminal_exit"]["exit_code"]), (&json!("t1"), &json!(1)));
}

/// Recorded from Claude Code 2.1: for these, only `task_started` tells that they run in the background.
#[test]
fn monitors_and_commands_of_subagents_are_background_tasks_too() {
    let started = |task: &str, tool: &str, background: bool| json!({ "type": "system", "subtype": "task_started", "task_id": task, "tool_use_id": tool, "is_backgrounded": background, "task_type": "local_bash" });
    let ended = |task: &str, tool: &str, status: &str| json!({ "type": "system", "subtype": "task_notification", "task_id": task, "tool_use_id": tool, "status": status, "summary": "x" });
    let mut t = Translator::new("s");
    t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "Monitor", "input": { "command": "tail -f x.log", "description": "Errors" } }])));
    let begun = updates(&t.feed(started("b1", "t1", true)));
    assert_eq!((&begun[0]["status"], &begun[0]["_meta"]["cognition.ai/backgroundShellId"]), (&json!("in_progress"), &json!("b1")));
    assert!(updates(&t.feed(result_of("t1", "Monitor started", json!({ "taskId": "b1", "persistent": false })))).is_empty());
    assert_eq!(updates(&t.feed(ended("b1", "t1", "stopped")))[0]["_meta"]["terminal_exit"], json!({ "exit_code": null }));

    t.feed(says("m2", Some("a1"), json!([{ "type": "tool_use", "id": "t2", "name": "Bash", "input": { "command": "npm test", "run_in_background": true } }])));
    let begun = updates(&t.feed(started("b2", "t2", true)));
    let owner = |u: &Value| u["_meta"]["cognition.ai/subagent_context"]["parentAgentId"].clone();
    assert_eq!((owner(&begun[0]), &begun[0]["_meta"]["cognition.ai/backgroundCommand"]), (json!("a1"), &json!("npm test")));
    let mut result = result_of("t2", "running", Value::Null);
    result["parent_tool_use_id"] = "a1".into();
    assert!(updates(&t.feed(result)).is_empty());
    let over = updates(&t.feed(ended("b2", "t2", "failed")));
    assert_eq!((owner(&over[0]), &over[0]["_meta"]["terminal_exit"]["exit_code"]), (json!("a1"), &json!(1)));

    // A command that is waited for ends as before.
    t.feed(says("m3", None, json!([{ "type": "tool_use", "id": "t3", "name": "Bash", "input": { "command": "ls" } }])));
    assert!(updates(&t.feed(started("b3", "t3", false))).is_empty());
    assert_eq!(updates(&t.feed(result_of("t3", "a", json!({ "stdout": "a" }))))[0]["status"], "completed");
}

#[test]
fn subagents_own_their_steps() {
    let mut t = Translator::new("s");
    let started = updates(&t.feed(says("m", None, json!([{ "type": "tool_use", "id": "a1", "name": "Agent", "input": { "description": "Count", "prompt": "Count files", "subagent_type": "Explore" } }]))));
    assert_eq!(started[1]["_meta"]["cognition.ai/subagent_started"]["title"], "Count");
    let inner = updates(&t.feed(says("m2", Some("a1"), json!([{ "type": "text", "text": "hi" }]))));
    assert_eq!(inner[0]["_meta"]["cognition.ai/subagent_context"]["parentAgentId"], "a1");
    let ended = updates(&t.feed(result_of("a1", "2 files", json!({}))));
    assert_eq!(ended[1]["_meta"]["cognition.ai/subagent_completed"], json!({ "agentId": "a1", "success": true, "summary": "2 files" }));
}

#[test]
fn tasks_follow_their_real_ids() {
    let mut t = Translator::new("s");
    t.feed(says("m", None, json!([{ "type": "tool_use", "id": "x", "name": "TaskCreate", "input": { "subject": "Write" } }])));
    t.feed(result_of("x", "ok", json!({ "task": { "id": "7" } })));
    let plan = updates(&t.feed(says("m", None, json!([{ "type": "tool_use", "id": "y", "name": "TaskUpdate", "input": { "taskId": "7", "status": "completed" } }]))));
    assert_eq!(plan[0]["entries"], json!([{ "content": "Write", "status": "completed" }]));
}

#[test]
fn permissions_can_change_the_command_or_remember_the_choice() {
    let ask = |t: &mut Translator| {
        t.feed(json!({ "type": "control_request", "request_id": "r1", "request": { "subtype": "can_use_tool", "tool_name": "Bash", "tool_use_id": "t1", "input": { "command": "ls" },
            "permission_suggestions": [{ "type": "addRules", "rules": [{ "toolName": "Bash", "ruleContent": "ls:*" }] }] } }))
    };
    let mut t = Translator::new("s");
    let outs = ask(&mut t);
    let Out::Event(Event::Permission { params, .. }) = &outs[0] else { panic!("{outs:?}") };
    assert_eq!(params["toolCall"]["_meta"]["cognition.ai/editableCommand"], "ls");
    assert_eq!(params["options"][1]["name"], "Allow and don't ask again: Bash(ls:*)");
    assert_eq!(t.permission_reply("r1", Some("allow_once"), Some("ls -a".into())).unwrap(), json!({ "behavior": "allow", "updatedInput": { "command": "ls -a" } }));
    assert!(t.permission_reply("r1", Some("allow_once"), None).is_none(), "answered twice");
    t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "Bash", "input": { "command": "ls", "description": "List" } }])));
    ask(&mut t);
    t.permission_reply("r1", Some("allow_once"), Some("ls -a".into()));
    let shown = updates(&t.feed(result_of("t1", "ok", json!({}))));
    assert_eq!((&shown[0]["rawInput"], &shown[1]["status"]), (&json!({ "command": "ls -a" }), &json!("completed")), "the step shows what really ran");
    ask(&mut t);
    assert_eq!(t.permission_reply("r1", Some("allow_always"), None).unwrap()["updatedPermissions"][0]["type"], "addRules");
    ask(&mut t);
    assert_eq!(t.permission_reply("r1", None, None).unwrap()["interrupt"], true);
}

#[test]
fn questions_accept_choices_and_own_answers() {
    let mut t = Translator::new("s");
    let input = json!({ "questions": [
        { "question": "Which?", "header": "DB", "options": [{ "label": "A", "description": "a" }, { "label": "B", "description": "b" }], "multiSelect": false },
        { "question": "More?", "header": "Extras", "options": [{ "label": "X", "description": "x" }, { "label": "Y", "description": "y" }], "multiSelect": true },
    ] });
    let outs = t.feed(json!({ "type": "control_request", "request_id": "q", "request": { "subtype": "can_use_tool", "tool_name": "AskUserQuestion", "input": input } }));
    let Out::Event(Event::Question { params, .. }) = &outs[0] else { panic!("{outs:?}") };
    let fields: Vec<_> = params["requestedSchema"]["properties"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(fields, ["q0", "q0_other", "q1", "q1_other"]);
    let reply = t.question_reply("q", &json!({ "action": "accept", "content": { "q0": "__other", "q0_other": "Mongo", "q1": ["X", "Y"] } })).unwrap();
    assert_eq!(reply["updatedInput"]["answers"], json!({ "Which?": "Mongo", "More?": "X, Y" }));
    assert_eq!(reply["updatedInput"]["questions"][0]["header"], "DB");
}

#[test]
fn turns_end_with_a_reason() {
    let end = |t: &mut Translator, message: Value| t.feed(message).into_iter().find_map(|o| if let Out::Done(r) = o { Some(r) } else { None });
    let mut t = Translator::new("s");
    assert_eq!(end(&mut t, json!({ "type": "result", "subtype": "success", "is_error": false, "result": "ok" })), Some(Ok("end_turn".into())));
    assert_eq!(end(&mut t, json!({ "type": "result", "subtype": "success", "is_error": true, "result": "Not logged in" })), Some(Err("Not logged in".into())));
    assert_eq!(end(&mut t, json!({ "type": "result", "subtype": "error_during_execution", "errors": ["boom"] })), Some(Err("boom".into())));
    assert_eq!(end(&mut t, json!({ "type": "result", "subtype": "success", "queued_turn_count": 1 })), None);
    t.interrupted = true;
    assert_eq!(end(&mut t, json!({ "type": "result", "subtype": "error_during_execution", "errors": [] })), Some(Ok("cancelled".into())));
}

struct Fake {
    lines: Lines<BufReader<ReadHalf<DuplexStream>>>,
    out: WriteHalf<DuplexStream>,
}

impl Fake {
    async fn read(&mut self) -> Value {
        serde_json::from_str(&self.lines.next_line().await.unwrap().expect("closed")).unwrap()
    }
    async fn write(&mut self, message: Value) {
        self.out.write_all(format!("{message}\n").as_bytes()).await.unwrap();
    }
}

fn connect() -> (Client, Fake) {
    let (ours, theirs) = duplex(64);
    let (reader, writer) = split(ours);
    let client = Client::new("s", reader, writer, |_| {}, |_| {});
    let (reader, out) = split(theirs);
    (client, Fake { lines: BufReader::new(reader).lines(), out })
}

#[tokio::test]
async fn controls_and_prompts_get_their_own_answers() {
    let (client, mut fake) = connect();
    let (mode, turn, ()) = tokio::join!(client.control(json!({ "subtype": "set_model" })), client.prompt("m1", "hi".into()), async {
        let (a, b) = (fake.read().await, fake.read().await);
        assert_eq!((&a["type"], &b["message"]["content"]), (&json!("control_request"), &json!("hi")));
        fake.write(json!({ "type": "result", "subtype": "success" })).await;
        fake.write(json!({ "type": "control_response", "response": { "subtype": "error", "request_id": a["request_id"], "error": "no" } })).await;
    });
    assert_eq!((mode, turn), (Err("no".into()), Ok("end_turn".into())));
}

#[tokio::test]
async fn a_dead_process_fails_everything_waiting() {
    let (client, mut fake) = connect();
    let (turn, ()) = tokio::join!(client.prompt("m2", "hi".into()), async {
        fake.read().await;
        drop(fake);
    });
    assert!(turn.is_err() && client.is_closed());
    assert!(client.control(json!({})).await.is_err());
}

#[test]
fn arguments_only_carry_real_choices() {
    let list = |o: &Options| o.arguments().iter().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>().join(" ");
    let new = list(&Options { id: "u".into(), model: Some("default".into()), folders: vec!["D:\\b c".into()], ..Options::default() });
    assert!(new.contains("--session-id u") && !new.contains("--model") && new.ends_with("--add-dir D:\\b c"));
    let old = list(&Options { id: "u".into(), resume: true, effort: Some("high".into()), mode: Some("plan".into()), ..Options::default() });
    assert!(old.contains("--resume u") && old.contains("--effort high") && old.contains("--permission-mode plan"));
}

/// The messages have the shape of real Claude Code 2.1.357 output.
#[test]
fn an_awaited_subagent_reports_once_without_internal_notes() {
    let mut t = Translator::new("s");
    let mut outs = t.feed(says("m", None, json!([{ "type": "tool_use", "id": "a1", "name": "Agent", "input": { "description": "List files", "prompt": "List", "subagent_type": "Explore" } }])));
    outs.extend(t.feed(json!({ "type": "system", "subtype": "task_started", "task_id": "x", "tool_use_id": "a1", "is_backgrounded": false, "task_type": "local_agent" })));
    outs.extend(t.feed(json!({ "type": "system", "subtype": "task_notification", "task_id": "x", "tool_use_id": "a1", "status": "completed", "summary": "hello.txt" })));
    outs.extend(t.feed(result_of("a1", "  <tools-used-before-summary>Glob</tools-used-before-summary>\n[Subagent hand-back] ...\n  hello.txt", json!({ "status": "completed", "agentId": "x", "content": [{ "type": "text", "text": "hello.txt" }] }))));
    let text = serde_json::to_string(&records(&outs)).unwrap();
    assert_eq!(text.matches("subagent_completed").count(), 1, "{text}");
    assert!(text.contains("hello.txt") && !text.contains("hand-back"), "{text}");
}

#[test]
fn changed_commands_reach_the_interface() {
    let outs = Translator::new("s").feed(json!({ "type": "system", "subtype": "commands_changed", "commands": [{ "name": "pdf", "description": "Read PDFs", "argumentHint": "" }] }));
    assert_eq!(updates(&outs)[0]["availableCommands"][0]["name"], "pdf");
}

#[test]
fn a_subscription_login_wins_over_keys_in_the_environment() {
    let names = |list: &[&str]| list.iter().map(|n| n.to_string()).collect::<Vec<_>>();
    let all = names(&["PATH", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"]);
    assert_eq!(pick_unwanted(&all, true), names(&["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]));
    // Without a subscription sign-in, the user's own key may still be used.
    assert!(pick_unwanted(&all, false).is_empty());
    let inside = names(&["CLAUDE_CODE_IN_CLAUDES_TERMINAL", "CLAUDE_CONFIG_DIR", "ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY"]);
    assert_eq!(pick_unwanted(&inside, false), names(&["CLAUDE_CODE_IN_CLAUDES_TERMINAL", "ANTHROPIC_BASE_URL"]));
}

#[test]
fn continuing_from_a_point_and_forking_use_the_official_flags() {
    let list = |options: &Options| options.arguments().iter().map(|a| a.to_string_lossy().into_owned()).collect::<Vec<_>>().join(" ");
    let back = list(&Options { id: "s".into(), resume: true, at: Some("leaf".into()), ..Options::default() });
    assert!(back.contains("--resume s --resume-session-at leaf") && !back.contains("--fork-session"), "{back}");
    let fork = list(&Options { id: "n".into(), from: Some("s".into()), at: Some("leaf".into()), ..Options::default() });
    assert!(fork.contains("--resume s --resume-session-at leaf --session-id n --fork-session"), "{fork}");
    // A new session has nothing to cut.
    assert!(!list(&Options { id: "s".into(), at: Some("leaf".into()), ..Options::default() }).contains("--resume"));
}

#[test]
fn a_session_from_elsewhere_becomes_an_ordinary_record() {
    let user = |uuid: &str, content: Value| json!({ "type": "user", "uuid": uuid, "parent_tool_use_id": null, "message": { "content": content } });
    let claude = |uuid: &str, content: Value| json!({ "type": "assistant", "uuid": uuid, "parent_tool_use_id": null, "message": { "id": uuid, "content": content } });
    let mut hidden = user("x", "secret".into());
    hidden["is_meta"] = true.into();
    let mut summary = user("s", "This session is being continued".into());
    summary["isCompactSummary"] = true.into();
    let log = translate::replay(&[
        summary,
        user("u1", "<system-reminder>ignore</system-reminder>\nhello".into()),
        hidden,
        claude("a1", json!([{ "type": "text", "text": "hi" }, { "type": "tool_use", "id": "t1", "name": "TaskCreate", "input": { "subject": "one" } }])),
        user("r1", json!([{ "type": "tool_result", "tool_use_id": "t1", "content": "Task #7 created successfully: one" }])),
        claude("a2", json!([{ "type": "tool_use", "id": "t2", "name": "TaskUpdate", "input": { "taskId": "7", "status": "completed" } }])),
        user("n", "<task-notification><x>1</x></task-notification>".into()),
        user("i", json!([{ "type": "text", "text": "[Request interrupted by user]" }])),
        user("u2", "<command-message>review</command-message><command-name>/review</command-name><command-args>12</command-args>".into()),
        user("u3", json!([{ "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "AA" } }, { "type": "text", "text": "this" }])),
        claude("a3", json!([{ "type": "text", "text": "ya" }])),
    ]);
    let kinds: Vec<_> = log.iter().map(|u| u["sessionUpdate"].as_str().unwrap()).collect();
    assert_eq!(kinds, ["agent_message_chunk", "user_message_chunk", "agent_message_chunk", "plan", "plan", "turn_end", "user_message_chunk", "turn_end", "user_message_chunk", "user_message_chunk", "agent_message_chunk", "turn_end"]);
    assert_eq!((&log[1]["content"]["text"], &log[1]["_meta"]["cognition.ai/clientMessageId"]), (&json!("hello"), &json!("u1")));
    assert_eq!(log[4]["entries"][0]["status"], "completed");
    assert_eq!((&log[5]["leaf"], &log[11]["leaf"]), (&json!("a2"), &json!("a3")));
    assert_eq!(log[6]["content"]["text"], "/review 12");
    assert_eq!((&log[8]["content"]["mimeType"], &log[9]["content"]["text"]), (&json!("image/png"), &json!("this")));
}

/// Recorded from Claude Code 2.1: a message to a subagent that was done starts it again, with the message as its step.
#[test]
fn a_subagent_that_is_woken_keeps_its_task() {
    let mut t = Translator::new("s");
    let started = |tool: &str, background: bool| json!({ "type": "system", "subtype": "task_started", "task_id": "x9", "tool_use_id": tool, "is_backgrounded": background, "task_type": "local_agent" });
    let mark = |u: &Value, name: &str| u["_meta"][format!("cognition.ai/{name}")].clone();
    t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "Agent", "input": { "description": "Count", "prompt": "Count." } }])));
    assert_eq!(mark(&updates(&t.feed(started("t1", false)))[0], "subagent_task"), json!({ "agentId": "t1", "taskId": "x9", "isBackground": false }));
    t.feed(result_of("t1", "two", json!({ "status": "completed", "agentId": "x9" })));

    t.feed(says("m2", None, json!([{ "type": "tool_use", "id": "t2", "name": "SendMessage", "input": { "to": "x9", "message": "And folders?" } }])));
    assert_eq!(mark(&updates(&t.feed(started("t2", true)))[0], "subagent_task")["taskId"], "x9");
    let told = updates(&t.feed(result_of("t2", "ok", json!({ "success": true, "resumedAgentId": "x9" }))));
    assert_eq!(mark(&told[0], "subagent_message"), json!({ "agentId": "x9", "taskId": "x9", "message": "And folders?" }));
    let over = updates(&t.feed(json!({ "type": "system", "subtype": "task_notification", "task_id": "x9", "tool_use_id": "t2", "status": "completed", "summary": "three" })));
    assert_eq!(mark(&over[0], "subagent_completed")["taskId"], "x9");

    // To another session, or refused: nothing to show.
    t.feed(says("m3", None, json!([{ "type": "tool_use", "id": "t3", "name": "SendMessage", "input": { "to": "someone", "message": "Hi" } }])));
    assert_eq!(updates(&t.feed(result_of("t3", "ok", json!({ "success": true })))).len(), 1);
}

#[test]
fn steps_from_the_app_are_a_plan() {
    let mut t = Translator::new("s");
    let shown = updates(&t.feed(says("m", None, json!([{ "type": "tool_use", "id": "t1", "name": "mcp__app__set_steps", "input": { "intro": "I fix it.", "steps": [{ "text": "Read", "status": "completed" }, { "text": "Write", "status": "in_progress" }] } }]))));
    assert_eq!(shown, [json!({ "sessionUpdate": "plan", "entries": [{ "content": "Read", "status": "completed" }, { "content": "Write", "status": "in_progress" }], "intro": "I fix it." })]);
    assert!(updates(&t.feed(result_of("t1", "Shown.", json!({})))).is_empty());
}

/// A tool call of the main agent, in the message `message`.
fn call(message: &str, id: &str, name: &str, input: Value) -> Value {
    json!({ "type": "assistant", "parent_tool_use_id": null, "message": { "id": message, "content": [{ "type": "tool_use", "id": id, "name": name, "input": input }] } })
}

#[test]
fn only_the_last_long_step_of_a_message_can_move_to_the_background() {
    use std::time::Duration;
    let now = Duration::ZERO;
    let mut t = Translator::new("s");
    t.feed(json!({ "type": "stream_event", "parent_tool_use_id": null, "event": { "type": "message_start", "message": { "id": "m1" } } }));
    t.feed(call("m1", "a", "Bash", json!({ "command": "one" })));
    assert!(t.movable(now).is_empty(), "more calls can still follow");
    t.feed(call("m1", "b", "Bash", json!({ "command": "two" })));
    t.feed(json!({ "type": "stream_event", "parent_tool_use_id": null, "event": { "type": "message_stop" } }));
    assert_eq!(t.movable(now), ["b"], "the second one waits for the first");
    assert!(t.movable(Duration::from_secs(3)).is_empty(), "a short command finishes by itself");
    t.feed(call("m2", "c", "Read", json!({ "file_path": "x" })));
    t.feed(call("m3", "d", "Bash", json!({ "command": "three", "run_in_background": true })));
    assert_eq!(t.movable(now), ["b"]);
    t.feed(json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "b", "content": "ok" }] } }));
    assert_eq!(t.movable(now), ["a"]);
    t.feed(json!({ "type": "result", "subtype": "success" }));
    assert!(t.movable(now).is_empty() && !t.busy());
}

#[tokio::test]
async fn a_message_during_a_long_command_moves_it_to_the_background() {
    let (client, mut fake) = connect();
    let first = tokio::spawn({ let client = client.clone(); async move { client.prompt("m1", "run it".into()).await } });
    fake.read().await;
    fake.write(call("x", "t1", "Bash", json!({ "command": "sleep 60" }))).await;
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    let second = tokio::spawn({ let client = client.clone(); async move { client.prompt("m2", "and this?".into()).await } });
    assert_eq!(fake.read().await["message"]["content"], "and this?");
    // The time in the translator is the real one, so this waits for real.
    std::thread::sleep(std::time::Duration::from_millis(3100));
    // Not registered yet the first time, so it is asked again.
    for moved in [false, true] {
        let ask = fake.read().await;
        assert_eq!((&ask["request"]["subtype"], &ask["request"]["tool_use_id"]), (&json!("background_tasks"), &json!("t1")));
        fake.write(json!({ "type": "control_response", "response": { "subtype": "success", "request_id": ask["request_id"], "response": { "backgrounded": moved } } })).await;
    }
    fake.write(json!({ "type": "user", "message": { "content": [{ "type": "tool_result", "tool_use_id": "t1", "content": "moved" }] }, "tool_use_result": { "backgroundTaskId": "b1" } })).await;
    fake.write(json!({ "type": "result", "subtype": "success" })).await;
    assert_eq!((first.await.unwrap(), second.await.unwrap()), (Ok("end_turn".into()), Ok("end_turn".into())));
}
