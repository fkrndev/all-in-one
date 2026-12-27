//! Translates what Codex's app server reports into the shape ACP agents use, so the interface need not know
//! which agent is working. No processes or files in here.

use acp::Event;
use claude::translate::Out;
use serde_json::{Value, json};
use std::collections::HashMap;

const M: &str = "cognition.ai/";
/// Tool output longer than this is cut, because the interface only needs the end of it.
const SHOWN: usize = 60_000;
const OTHER: &str = "__other__";

/// A command that runs, with what it has printed.
struct Running {
    command: String,
    out: String,
    owner: Option<String>,
}

#[derive(Default)]
pub struct Translator {
    session: String,
    /// The message or thought being written; a new one starts a new paragraph.
    writing: Option<String>,
    commands: HashMap<String, Running>,
    /// Subagents by thread, and whether they are done.
    agents: HashMap<String, bool>,
    /// What the main thread used last: tokens and the size of its window.
    pub usage: (u64, u64),
}

fn tail(text: &str) -> &str {
    let mut from = text.len().saturating_sub(SHOWN);
    while !text.is_char_boundary(from) {
        from += 1;
    }
    &text[from..]
}

fn content(text: &str) -> Value {
    json!([{ "type": "content", "content": { "type": "text", "text": tail(text) } }])
}

fn chunk(kind: &str, text: &str) -> Value {
    json!({ "sessionUpdate": kind, "content": { "type": "text", "text": text } })
}

fn marker(agent: &str, status: &str, name: &str, value: Value) -> Value {
    json!({ "sessionUpdate": "tool_call_update", "toolCallId": agent, "status": status, "_meta": { format!("{M}{name}"): value } })
}

/// The command as the agent wrote it, without the shell Codex starts for it.
pub fn command(item: &Value) -> String {
    let parts: Vec<_> = item["commandActions"].as_array().into_iter().flatten().filter_map(|action| action["command"].as_str()).collect();
    match parts.as_slice() {
        [one] => (*one).to_owned(),
        _ => item["command"].as_str().unwrap_or_default().to_owned(),
    }
}

/// The text before and after, as far as a unified diff shows it.
fn sides(diff: &str) -> (String, String) {
    let (mut old, mut new) = (String::new(), String::new());
    for line in diff.lines().filter(|line| !line.starts_with("@@") && !line.starts_with('\\')) {
        let (mark, rest) = line.split_at(line.chars().next().map_or(0, char::len_utf8));
        if mark != "+" {
            old += rest;
            old.push('\n');
        }
        if mark != "-" {
            new += rest;
            new.push('\n');
        }
    }
    (old, new)
}

fn diffs(item: &Value) -> Vec<Value> {
    let one = |change: &Value| {
        let text = change["diff"].as_str().unwrap_or_default();
        match change["kind"]["type"].as_str() {
            Some("add") => json!({ "type": "diff", "path": change["path"], "newText": text }),
            Some("delete") => json!({ "type": "diff", "path": change["path"], "oldText": text, "newText": "" }),
            _ => {
                let (old, new) = sides(text);
                json!({ "type": "diff", "path": change["path"], "oldText": old, "newText": new })
            }
        }
    };
    item["changes"].as_array().into_iter().flatten().map(one).collect()
}

/// What a finished tool of a server answered.
fn answered(item: &Value) -> Vec<Value> {
    if let Some(error) = item["error"]["message"].as_str() {
        return vec![json!({ "type": "content", "content": { "type": "text", "text": error } })];
    }
    let shown = |part: &Value| match part["type"].as_str() {
        Some("text") => json!({ "type": "content", "content": { "type": "text", "text": tail(part["text"].as_str().unwrap_or_default()) } }),
        Some("image") => json!({ "type": "content", "content": part }),
        other => json!({ "type": "content", "content": { "type": "text", "text": format!("[{}]", other.unwrap_or("content")) } }),
    };
    item["result"]["content"].as_array().into_iter().flatten().map(shown).collect()
}

impl Translator {
    pub fn new(session: String) -> Self {
        Self { session, ..Self::default() }
    }

    fn show(&self, update: Value) -> Out {
        Out::Event(Event::Update(json!({ "sessionId": self.session, "update": update })))
    }

    fn notice(&self, name: &str, mut params: Value) -> Out {
        params["sessionId"] = self.session.clone().into();
        Out::Event(Event::Notice { name: name.to_owned(), params })
    }

    fn both(&self, out: &mut Vec<Out>, update: Value) {
        out.push(self.show(update.clone()));
        out.push(Out::Record(update));
    }

    fn owned(mut update: Value, owner: Option<&str>) -> Value {
        if let Some(owner) = owner {
            update["_meta"][format!("{M}subagent_context")] = json!({ "parentAgentId": owner });
        }
        update
    }

    /// `child` is the thread of a subagent, when the news comes from one.
    pub fn feed(&mut self, method: &str, params: &Value, child: Option<&str>) -> Vec<Out> {
        let mut out = Vec::new();
        let item = &params["item"];
        match method {
            "item/agentMessage/delta" => self.write("agent_message_chunk", params, child, &mut out),
            "item/reasoning/summaryTextDelta" => self.write("agent_thought_chunk", params, child, &mut out),
            "item/reasoning/summaryPartAdded" if params["summaryIndex"].as_u64().unwrap_or_default() > 0 => out.push(self.show(Self::owned(chunk("agent_thought_chunk", "\n\n"), child))),
            "item/started" => self.started(item, child, &mut out),
            "item/completed" => self.completed(item, child, &mut out),
            "item/commandExecution/outputDelta" => {
                let id = params["itemId"].as_str().unwrap_or_default();
                if let Some(running) = self.commands.get_mut(id) {
                    running.out += params["delta"].as_str().unwrap_or_default();
                    if running.out.len() > 2 * SHOWN {
                        running.out = tail(&running.out).to_owned();
                    }
                    let update = json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "in_progress", "content": content(&running.out), "_meta": { format!("{M}terminalPreview"): true } });
                    let update = Self::owned(update, running.owner.as_deref());
                    out.push(self.show(update));
                }
            }
            "turn/plan/updated" if child.is_none() => {
                let status = |step: &Value| if step["status"] == "inProgress" { "in_progress".into() } else { step["status"].clone() };
                let entries: Vec<_> = params["plan"].as_array().into_iter().flatten().map(|step| json!({ "content": step["step"], "status": status(step) })).collect();
                self.both(&mut out, json!({ "sessionUpdate": "plan", "entries": entries, "intro": params["explanation"] }));
            }
            "thread/tokenUsage/updated" if child.is_none() => {
                let usage = &params["tokenUsage"];
                self.usage = (usage["last"]["totalTokens"].as_u64().unwrap_or_default(), usage["modelContextWindow"].as_u64().unwrap_or(self.usage.1));
                out.push(self.show(json!({ "sessionUpdate": "usage_update", "used": self.usage.0, "size": self.usage.1 })));
            }
            "thread/compacted" if child.is_none() => out.push(self.notice("compacted", json!({}))),
            "error" if params["willRetry"] == true && child.is_none() => out.push(self.notice("retry", json!({ "attempt": 1, "max": 5, "error": params["error"]["message"] }))),
            "turn/completed" => self.over(&params["turn"], child, &mut out),
            _ => {}
        }
        out
    }

    fn write(&mut self, kind: &str, params: &Value, child: Option<&str>, out: &mut Vec<Out>) {
        let id = params["itemId"].as_str().unwrap_or_default();
        let text = params["delta"].as_str().unwrap_or_default();
        // Two messages in a row would otherwise run into each other.
        let lead = if child.is_none() && self.writing.as_deref().is_some_and(|last| last != id) { "\n\n" } else { "" };
        if child.is_none() {
            self.writing = Some(id.to_owned());
        }
        out.push(self.show(Self::owned(chunk(kind, &format!("{lead}{text}")), child)));
    }

    fn started(&mut self, item: &Value, child: Option<&str>, out: &mut Vec<Out>) {
        let Some(id) = item["id"].as_str() else { return };
        let mut call = match item["type"].as_str().unwrap_or_default() {
            "commandExecution" => {
                let command = command(item);
                let title = format!("Ran {}", command.split_whitespace().next().unwrap_or("a command"));
                self.commands.insert(id.to_owned(), Running { command: command.clone(), out: String::new(), owner: child.map(str::to_owned) });
                json!({ "title": title, "kind": "execute", "rawInput": { "command": command } })
            }
            "fileChange" => {
                let diffs = diffs(item);
                let places: Vec<_> = diffs.iter().map(|diff| json!({ "path": diff["path"] })).collect();
                let title = if item["changes"].as_array().is_some_and(|all| all.iter().all(|change| change["kind"]["type"] == "add")) { "Write file" } else { "Edit file" };
                json!({ "title": title, "kind": "edit", "content": diffs, "locations": places })
            }
            "mcpToolCall" => {
                json!({ "title": format!("Used {} from {}", item["tool"].as_str().unwrap_or("a tool"), item["server"].as_str().unwrap_or("a server")), "kind": "other", "rawInput": item["arguments"] })
            }
            "dynamicToolCall" => json!({ "title": format!("Used {}", item["tool"].as_str().unwrap_or("a tool")), "kind": "other", "rawInput": item["arguments"] }),
            "webSearch" => json!({ "title": format!("Searched the web for {}", item["query"].as_str().unwrap_or_default()), "kind": "fetch" }),
            "imageView" => json!({ "title": "Read file", "kind": "read", "locations": [{ "path": item["path"] }] }),
            "imageGeneration" => json!({ "title": "Made a picture", "kind": "other" }),
            _ => return,
        };
        if child.is_none() {
            self.writing = None;
        }
        call["sessionUpdate"] = "tool_call".into();
        call["toolCallId"] = id.into();
        call["status"] = "in_progress".into();
        self.both(out, Self::owned(call, child));
    }

    fn completed(&mut self, item: &Value, child: Option<&str>, out: &mut Vec<Out>) {
        let Some(id) = item["id"].as_str() else { return };
        let text = |key: &str| item[key].as_str().unwrap_or_default();
        let good = !matches!(item["status"].as_str(), Some("failed" | "declined"));
        let mut update = match item["type"].as_str().unwrap_or_default() {
            "agentMessage" if !text("text").is_empty() => return out.push(Out::Record(Self::owned(chunk("agent_message_chunk", text("text")), child))),
            "reasoning" => {
                let thoughts = item["summary"].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join("\n\n");
                if !thoughts.is_empty() {
                    out.push(Out::Record(Self::owned(chunk("agent_thought_chunk", &thoughts), child)));
                }
                return;
            }
            "commandExecution" => {
                let printed = self.commands.remove(id).map(|running| running.out).unwrap_or_default();
                let mut printed = item["aggregatedOutput"].as_str().map(str::to_owned).unwrap_or(printed);
                let code = item["exitCode"].as_i64();
                if let Some(code) = code.filter(|code| *code != 0) {
                    printed = format!("{}\nExited with code {code}", printed.trim_end()).trim_start().to_owned();
                }
                if item["status"] == "declined" {
                    printed = "Not allowed.".into();
                }
                json!({ "content": content(&printed), "_meta": { "terminal_exit": { "terminal_id": id, "exit_code": code, "signal": null } } })
            }
            "fileChange" => json!({ "content": diffs(item) }),
            "mcpToolCall" => json!({ "content": answered(item) }),
            "webSearch" => json!({ "title": format!("Searched the web for {}", text("query")) }),
            "imageGeneration" | "dynamicToolCall" | "imageView" => json!({}),
            "subAgentActivity" => return self.agent(item, out),
            "collabAgentToolCall" => return self.spawned(item, out),
            _ => return,
        };
        update["sessionUpdate"] = "tool_call_update".into();
        update["toolCallId"] = id.into();
        // An exit code other than 0 is a result, not a failure of the step.
        update["status"] = if good || item["exitCode"].is_i64() { "completed" } else { "failed" }.into();
        self.both(out, Self::owned(update, child));
        if good && item["type"] == "imageGeneration" {
            let name: String = item["revisedPrompt"].as_str().and_then(|text| text.lines().next()).unwrap_or("Picture").chars().take(120).collect();
            let content = if !text("savedPath").is_empty() {
                json!({ "type": "resource_link", "uri": item["savedPath"], "name": name })
            } else if !text("result").is_empty() {
                json!({ "type": "image", "mimeType": "image/png", "data": item["result"], "name": name })
            } else {
                return;
            };
            self.both(out, Self::owned(json!({ "sessionUpdate": "agent_message_chunk", "content": content }), child));
        }
    }

    fn agent(&mut self, item: &Value, out: &mut Vec<Out>) {
        let Some(thread) = item["agentThreadId"].as_str() else { return };
        let path = item["agentPath"].as_str().unwrap_or_default();
        let name = path.rsplit('/').next().filter(|name| !name.is_empty()).unwrap_or("Subagent");
        match item["kind"].as_str() {
            Some("started") => self.begin(thread, name, &Value::Null, &item["model"], out),
            Some("interrupted") => self.end(thread, false, "It was stopped.", out),
            Some("completed") => self.end(thread, true, "", out),
            _ => {}
        }
    }

    fn spawned(&mut self, item: &Value, out: &mut Vec<Out>) {
        if item["tool"] == "spawnAgent" {
            for thread in item["receiverThreadIds"].as_array().into_iter().flatten().filter_map(Value::as_str) {
                self.begin(thread, "Subagent", &item["prompt"], &item["model"], out);
            }
        }
        for (thread, state) in item["agentsStates"].as_object().into_iter().flatten() {
            let said = state["message"].as_str().unwrap_or_default();
            match state["status"].as_str() {
                Some("completed") => self.end(thread, true, said, out),
                Some("errored" | "interrupted" | "shutdown") => self.end(thread, false, said, out),
                _ => {}
            }
        }
    }

    fn begin(&mut self, thread: &str, name: &str, task: &Value, model: &Value, out: &mut Vec<Out>) {
        if self.agents.insert(thread.to_owned(), false).is_none() {
            self.both(out, marker(thread, "in_progress", "subagent_started", json!({ "agentId": thread, "title": name, "task": task, "profile": null, "model": model, "isBackground": true })));
        }
    }

    fn end(&mut self, thread: &str, good: bool, said: &str, out: &mut Vec<Out>) {
        if self.agents.insert(thread.to_owned(), true) == Some(false) {
            self.both(out, marker(thread, "completed", "subagent_completed", json!({ "agentId": thread, "success": good, "summary": said })));
        }
    }

    fn over(&mut self, turn: &Value, child: Option<&str>, out: &mut Vec<Out>) {
        let failure = turn["error"]["message"].as_str().unwrap_or("Codex stopped with an error");
        if let Some(child) = child {
            let said = turn["items"].as_array().into_iter().flatten().rev().find_map(|item| item["text"].as_str()).unwrap_or_default();
            return match turn["status"].as_str() {
                Some("completed") => self.end(child, true, said, out),
                Some("interrupted") => self.end(child, false, "It was stopped.", out),
                _ => self.end(child, false, failure, out),
            };
        }
        self.writing = None;
        // What still runs after the turn goes on in the background; its end is reported like that of any command.
        let left: Vec<_> = self.commands.iter().filter(|(_, running)| running.owner.is_none()).map(|(id, running)| {
            json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": "in_progress", "_meta": { format!("{M}background"): true, format!("{M}backgroundShellId"): id, format!("{M}backgroundCommand"): running.command } })
        }).collect();
        for update in left {
            self.both(out, update);
        }
        out.push(Out::Record(json!({ "sessionUpdate": "turn_end", "leaf": turn["id"] })));
        out.push(Out::Done(match turn["status"].as_str() {
            Some("interrupted") => Ok("cancelled".into()),
            Some("failed") => Err(failure.to_owned()),
            _ => Ok("end_turn".into()),
        }));
    }
}

/// What a request of Codex looks like to the user: the permission's `toolCall` and `options`, or null for anything else.
pub fn permission(method: &str, params: &Value) -> Value {
    let mut options = vec![json!({ "optionId": "accept", "name": "Allow once", "kind": "allow_once" })];
    let mut call = match method {
        "item/commandExecution/requestApproval" => {
            let command = command(params);
            json!({ "title": format!("run {}", command.split_whitespace().next().unwrap_or("a command")), "kind": "execute", "rawInput": { "command": command, "description": params["reason"] } })
        }
        "item/fileChange/requestApproval" => json!({ "title": params["reason"].as_str().unwrap_or("change files"), "kind": "edit" }),
        "item/permissions/requestApproval" => json!({ "title": params["reason"].as_str().unwrap_or("use more than it is allowed to"), "kind": "other", "rawInput": params["permissions"] }),
        _ => return Value::Null,
    };
    call["toolCallId"] = params["itemId"].clone();
    options.push(json!({ "optionId": "acceptForSession", "name": "Allow for this session", "kind": "allow_always" }));
    options.push(json!({ "optionId": "decline", "name": "Deny", "kind": "reject_once" }));
    json!({ "toolCall": call, "options": options })
}

/// The answer to [`permission`]. No option means that the user stopped the agent.
pub fn permitted(method: &str, params: &Value, option: Option<&str>) -> Value {
    let option = option.unwrap_or("cancel");
    if method == "item/permissions/requestApproval" {
        let granted = option.starts_with("accept").then(|| params["permissions"].as_object().map(|all| all.iter().filter(|(_, value)| !value.is_null()).map(|(key, value)| (key.clone(), value.clone())).collect::<serde_json::Map<_, _>>())).flatten();
        return json!({ "permissions": granted.unwrap_or_default(), "scope": if option == "acceptForSession" { "session" } else { "turn" } });
    }
    json!({ "decision": option })
}

/// Codex's questions as an ACP form.
pub fn form(params: &Value) -> Value {
    let mut fields = serde_json::Map::new();
    let mut required = Vec::new();
    for question in params["questions"].as_array().into_iter().flatten() {
        let id = question["id"].as_str().unwrap_or_default();
        let mut field = json!({ "type": "string", "title": question["header"], "description": question["question"] });
        let mut choices: Vec<_> = question["options"].as_array().into_iter().flatten().map(|o| json!({ "const": o["label"], "title": o["label"], "description": o["description"] })).collect();
        if !choices.is_empty() {
            if question["isOther"] == true {
                choices.push(json!({ "const": OTHER, "title": "Other", "description": "Write your own answer below" }));
                fields.insert(format!("{id}_other"), json!({ "type": "string", "title": "Your own answer, if you chose Other" }));
            }
            field["oneOf"] = choices.into();
        }
        fields.insert(id.to_owned(), field);
        required.push(id.to_owned());
    }
    json!({ "type": "object", "properties": fields, "required": required })
}

pub fn answers(params: &Value, answer: &Value) -> Value {
    let mut all = serde_json::Map::new();
    for id in params["questions"].as_array().into_iter().flatten().filter_map(|question| question["id"].as_str()) {
        let chosen = answer["content"][id].as_str().unwrap_or_default();
        let text = if chosen == OTHER { answer["content"][format!("{id}_other")].as_str().unwrap_or("Other") } else { chosen };
        let given: &[&str] = if text.is_empty() || answer["action"] != "accept" { &[] } else { &[text] };
        all.insert(id.to_owned(), json!({ "answers": given }));
    }
    json!({ "answers": all })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shown(outs: &[Out]) -> Vec<Value> {
        outs.iter().filter_map(|out| match out { Out::Event(Event::Update(params)) => Some(params["update"].clone()), _ => None }).collect()
    }

    #[test]
    fn generated_pictures_appear_once_in_the_answer_and_in_history() {
        let mut t = Translator::new("codex:s".into());
        for (path, kind) in [(json!("cat.png"), "resource_link"), (Value::Null, "image")] {
            let item = json!({ "type": "imageGeneration", "id": "g", "savedPath": path, "result": "AQID", "status": "completed" });
            let out = t.feed("item/completed", &json!({ "item": item }), None);
            let updates = shown(&out);
            assert_eq!(updates.len(), 2);
            assert_eq!(updates[1]["sessionUpdate"], "agent_message_chunk");
            assert_eq!(updates[1]["content"]["type"], kind);
            assert_eq!(out.last(), Some(&Out::Record(updates[1].clone())));
        }
    }

    /// Recorded from Codex 0.180.
    fn ran(status: &str, output: Value, code: Value) -> Value {
        json!({ "item": { "type": "commandExecution", "id": "exec-1", "command": "\"C:\\\\WINDOWS\\\\powershell.exe\" -Command 'echo hello; exit 3'", "status": status, "commandActions": [{ "type": "unknown", "command": "echo hello; exit 3" }], "aggregatedOutput": output, "exitCode": code } })
    }

    #[test]
    fn a_command_shows_what_the_agent_wrote_and_what_came_out() {
        let mut t = Translator::new("codex:s".into());
        let begin = shown(&t.feed("item/started", &ran("inProgress", Value::Null, Value::Null), None));
        assert_eq!((&begin[0]["title"], &begin[0]["rawInput"]["command"]), (&json!("Ran echo"), &json!("echo hello; exit 3")));
        let live = shown(&t.feed("item/commandExecution/outputDelta", &json!({ "itemId": "exec-1", "delta": "hel" }), None));
        assert_eq!(live[0]["content"][0]["content"]["text"], "hel");
        let end = shown(&t.feed("item/completed", &ran("failed", "hello\r\n".into(), 3.into()), None));
        assert_eq!((&end[0]["status"], &end[0]["content"][0]["content"]["text"]), (&json!("completed"), &json!("hello\nExited with code 3")));
    }

    #[test]
    fn changes_become_two_sides() {
        let mut t = Translator::new("s".into());
        let change = json!({ "item": { "type": "fileChange", "id": "f", "status": "completed", "changes": [{ "path": "a.js", "kind": { "type": "update" }, "diff": "@@ -1,2 +1,2 @@\n let a = 1;\n-let b = 2;\n+let b = 3;\n" }, { "path": "b.js", "kind": { "type": "add" }, "diff": "new\n" }] } });
        let update = &shown(&t.feed("item/completed", &change, None))[0];
        assert_eq!((&update["content"][0]["oldText"], &update["content"][0]["newText"]), (&json!("let a = 1;\nlet b = 2;\n"), &json!("let a = 1;\nlet b = 3;\n")));
        assert_eq!(update["content"][1], json!({ "type": "diff", "path": "b.js", "newText": "new\n" }));
    }

    #[test]
    fn turns_end_and_leave_commands_in_the_background() {
        let mut t = Translator::new("s".into());
        t.feed("item/started", &ran("inProgress", Value::Null, Value::Null), None);
        let outs = t.feed("turn/completed", &json!({ "turn": { "id": "t1", "status": "completed" } }), None);
        assert_eq!(shown(&outs)[0]["_meta"]["cognition.ai/backgroundShellId"], "exec-1");
        assert_eq!(outs.last(), Some(&Out::Done(Ok("end_turn".into()))));
        assert_eq!(t.feed("turn/completed", &json!({ "turn": { "id": "t2", "status": "failed", "error": { "message": "limit" } } }), None).last(), Some(&Out::Done(Err("limit".into()))));
    }

    #[test]
    fn subagents_have_a_beginning_an_end_and_their_own_steps() {
        let mut t = Translator::new("s".into());
        let begin = shown(&t.feed("item/completed", &json!({ "item": { "type": "subAgentActivity", "id": "x", "kind": "started", "agentThreadId": "kid", "agentPath": "/root/count" } }), None));
        assert_eq!(begin[0]["_meta"]["cognition.ai/subagent_started"]["title"], "count");
        let step = shown(&t.feed("item/started", &ran("inProgress", Value::Null, Value::Null), Some("kid")));
        assert_eq!(step[0]["_meta"]["cognition.ai/subagent_context"]["parentAgentId"], "kid");
        let outs = t.feed("turn/completed", &json!({ "turn": { "status": "completed", "items": [{ "type": "agentMessage", "text": "2 files" }] } }), Some("kid"));
        assert_eq!(shown(&outs)[0]["_meta"]["cognition.ai/subagent_completed"]["summary"], "2 files");
        assert!(!outs.iter().any(|out| matches!(out, Out::Done(_))), "the main turn goes on");
    }

    #[test]
    fn questions_and_permissions_are_answered_in_its_own_words() {
        let asked = json!({ "questions": [{ "id": "db", "header": "Database", "question": "Which?", "isOther": true, "options": [{ "label": "Postgres", "description": "" }] }] });
        assert_eq!(form(&asked)["properties"]["db"]["oneOf"].as_array().unwrap().len(), 2);
        assert_eq!(answers(&asked, &json!({ "action": "accept", "content": { "db": OTHER, "db_other": "SQLite" } }))["answers"]["db"]["answers"], json!(["SQLite"]));
        assert_eq!(answers(&asked, &json!({ "action": "decline" }))["answers"]["db"]["answers"], json!([]));
        assert_eq!(permitted("item/fileChange/requestApproval", &Value::Null, None), json!({ "decision": "cancel" }));
        let more = json!({ "permissions": { "network": { "enabled": true }, "fileSystem": null } });
        assert_eq!(permitted("item/permissions/requestApproval", &more, Some("accept")), json!({ "permissions": { "network": { "enabled": true } }, "scope": "turn" }));
        assert_eq!(permitted("item/permissions/requestApproval", &more, Some("decline"))["permissions"], json!({}));
    }
}
