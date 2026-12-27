//! Translates Claude Code's `stream-json` messages into the shape ACP agents use,
//! so the interface need not know which agent is working. No processes or files in here.

use acp::Event;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

/// Tool output longer than this is cut, because the interface only needs the end of it.
const MAX_OUTPUT: usize = 60_000;
/// Newer models send what they tell the user between two steps as thinking, without a mark. It is there at once, while a
/// thought takes its time: of 498 blocks in a real conversation, all 80 notes took under 30 ms, and all thoughts over 100.
const AT_ONCE: Duration = Duration::from_millis(100);

/// The thinking block that is arriving. `note` tells what it turned out to be; until then its text waits.
struct Thinking {
    since: Instant,
    text: String,
    note: Option<bool>,
}

impl Default for Thinking {
    fn default() -> Self {
        Self { since: Instant::now(), text: String::new(), note: None }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Out {
    Event(Event),
    /// A complete part of the conversation, to be kept in the app's record.
    Record(Value),
    /// The turn ended: the reason, or an error message.
    Done(Result<String, String>),
}

/// Permissions or questions not answered yet.
enum Ask {
    Tool { call: String, input: Value, suggestions: Value },
    Question { input: Value },
    Form,
}

#[derive(Default)]
pub struct Translator {
    session: String,
    asks: HashMap<String, Ask>,
    /// Messages whose text was already streamed bit by bit, so that it does not appear twice.
    streamed: HashSet<String>,
    message: String,
    thinking: Option<Thinking>,
    /// `tool_use` blocks not finished yet: name and input.
    tools: HashMap<String, (String, Value, Option<String>)>,
    /// The unfinished ones of the main conversation in order: ID, the message they came in, and since when.
    order: Vec<(String, String, Instant)>,
    /// The message being written right now; more tool calls can still follow in it.
    writing: Option<String>,
    /// How many messages the main agent has started. One more means it has read what was sent before.
    pub started: u64,
    /// Those whose command the user changed.
    edited: HashSet<String>,
    /// Background tasks: task ID to the ID of its `tool_use`, whether it is a subagent, and the subagent that started it.
    tasks: HashMap<String, (String, bool, Option<String>)>,
    /// The task IDs of all subagents so far.
    agents: HashSet<String>,
    todos: Vec<(String, Value)>,
    /// The last message of the main conversation: where to continue when what follows is undone.
    leaf: Value,
    running: bool,
    pub interrupted: bool,
}

/// The list of `/` commands in ACP's shape.
pub fn commands(list: &Value) -> Value {
    let list: Vec<_> = list.as_array().into_iter().flatten().map(|c| json!({ "name": c["name"], "description": c["description"], "input": { "hint": c["argumentHint"] } })).collect();
    json!({ "sessionUpdate": "available_commands_update", "availableCommands": list })
}

impl Translator {
    pub fn new(session: impl Into<String>) -> Self {
        Self { session: session.into(), ..Self::default() }
    }

    fn update(&self, update: Value) -> Out {
        Out::Event(Event::Update(json!({ "sessionId": self.session, "update": update })))
    }

    fn notice(&self, name: &str, mut params: Value) -> Out {
        params["sessionId"] = self.session.clone().into();
        Out::Event(Event::Notice { name: name.to_owned(), params })
    }

    /// Show it now and add it to the record.
    fn both(&self, out: &mut Vec<Out>, update: Value) {
        out.push(self.update(update.clone()));
        out.push(Out::Record(update));
    }

    pub fn feed(&mut self, message: Value) -> Vec<Out> {
        let mut out = Vec::new();
        if matches!(message["type"].as_str(), Some("assistant" | "user")) && message["parent_tool_use_id"].is_null() && message["uuid"].is_string() {
            self.leaf = message["uuid"].clone();
        }
        match message["type"].as_str().unwrap_or_default() {
            "stream_event" => self.stream(&message, &mut out),
            "assistant" => self.assistant(&message, &mut out),
            "user" => self.results(&message, &mut out),
            "system" => self.system(&message, &mut out),
            "result" => self.result(&message, &mut out),
            "prompt_suggestion" => out.push(self.notice("suggestion", json!({ "text": message["suggestion"] }))),
            "rate_limit_event" => out.push(self.notice("rate_limit", message["rate_limit_info"].clone())),
            "control_request" => self.request(&message, &mut out),
            "control_cancel_request" => {
                if let Some(id) = message["request_id"].as_str().filter(|id| self.asks.remove(*id).is_some()) {
                    out.push(self.notice("ask_canceled", json!({ "id": id })));
                }
            }
            _ => {}
        }
        out
    }

    pub fn busy(&self) -> bool {
        self.running
    }

    /// Commands and subagents the main agent waits for, which could go on in the background so that it can read a message.
    /// One that later calls of the same message wait for has to finish first, because those would start too early.
    pub fn movable(&self, after: Duration) -> Vec<String> {
        if !self.asks.is_empty() {
            return Vec::new();
        }
        let ready = |(at, (id, message, since)): (usize, &(String, String, Instant))| {
            let (name, input, _) = self.tools.get(id)?;
            let fits = (is_agent(name) || matches!(name.as_str(), "Bash" | "PowerShell"))
                && input["run_in_background"] != true
                && since.elapsed() >= after
                && self.writing.as_ref() != Some(message)
                && !self.order[at + 1..].iter().any(|(_, other, _)| other == message)
                && !self.tasks.values().any(|(tool, ..)| tool == id);
            fits.then(|| id.clone())
        };
        self.order.iter().enumerate().filter_map(ready).collect()
    }

    /// Claude can start a turn by itself, for example when a background task ends.
    fn begin(&mut self, out: &mut Vec<Out>) {
        if !self.running {
            self.running = true;
            out.push(self.notice("turn", json!({ "running": true })));
        }
    }

    fn stream(&mut self, message: &Value, out: &mut Vec<Out>) {
        if !message["parent_tool_use_id"].is_null() {
            return;
        }
        let event = &message["event"];
        match event["type"].as_str().unwrap_or_default() {
            "message_start" => {
                self.message = event["message"]["id"].as_str().unwrap_or_default().to_owned();
                self.writing = Some(self.message.clone());
                self.started += 1;
                self.begin(out);
            }
            "message_stop" => self.writing = None,
            "content_block_start" => self.thinking = (event["content_block"]["type"] == "thinking").then(Thinking::default),
            "content_block_stop" => drop(self.settle(out)),
            "content_block_delta" => {
                let delta = &event["delta"];
                let (kind, text) = match delta["type"].as_str() {
                    Some("text_delta") => ("agent_message_chunk", &delta["text"]),
                    Some("thinking_delta") => {
                        if let Some(thinking) = self.thinking.as_mut().filter(|thinking| thinking.note.is_none()) {
                            thinking.text += delta["thinking"].as_str().unwrap_or_default();
                            if thinking.since.elapsed() >= AT_ONCE {
                                self.settle(out);
                            }
                            return;
                        }
                        ("agent_thought_chunk", &delta["thinking"])
                    }
                    _ => return,
                };
                if text.as_str().is_some_and(|text| !text.is_empty()) {
                    self.streamed.insert(self.message.clone());
                    out.push(self.update(chunk(kind, text)));
                }
            }
            _ => {}
        }
    }

    /// Decides whether the thinking that arrived is a thought or a note to the user, and shows it. `true` for a note.
    fn settle(&mut self, out: &mut Vec<Out>) -> bool {
        let Some(thinking) = self.thinking.as_mut() else { return false };
        if let Some(note) = thinking.note {
            return note;
        }
        let note = thinking.since.elapsed() < AT_ONCE;
        thinking.note = Some(note);
        let text = std::mem::take(&mut thinking.text);
        if !text.is_empty() {
            self.streamed.insert(self.message.clone());
            out.push(self.update(chunk(if note { "agent_message_chunk" } else { "agent_thought_chunk" }, &text.into())));
        }
        note
    }

    fn assistant(&mut self, message: &Value, out: &mut Vec<Out>) {
        let parent = message["parent_tool_use_id"].as_str().map(str::to_owned);
        if parent.is_none() {
            self.begin(out);
            self.context(&message["message"], out);
        }
        let thinks = message["message"]["content"].as_array().is_some_and(|all| all.iter().any(|block| block["type"] == "thinking"));
        let note = parent.is_none() && thinks && self.settle(out);
        let seen = parent.is_none() && message["message"]["id"].as_str().is_some_and(|id| self.streamed.contains(id));
        for block in message["message"]["content"].as_array().into_iter().flatten() {
            let (kind, text) = match block["type"].as_str() {
                Some("image") if block["source"]["data"].is_string() => {
                    let image = json!({ "type": "image", "mimeType": block["source"]["media_type"], "data": block["source"]["data"] });
                    self.both(out, owned(json!({ "sessionUpdate": "agent_message_chunk", "content": image }), parent.as_deref()));
                    continue;
                }
                Some("text") => ("agent_message_chunk", &block["text"]),
                Some("thinking") => (if note { "agent_message_chunk" } else { "agent_thought_chunk" }, &block["thinking"]),
                Some("tool_use") => {
                    if let Some(id) = block["id"].as_str().filter(|_| parent.is_none()) {
                        self.order.push((id.to_owned(), message["message"]["id"].as_str().unwrap_or_default().to_owned(), Instant::now()));
                    }
                    self.tool(block, parent.as_deref(), out);
                    continue;
                }
                _ => continue,
            };
            if text.as_str().is_none_or(str::is_empty) {
                continue;
            }
            let update = owned(chunk(kind, text), parent.as_deref());
            if !seen {
                out.push(self.update(update.clone()));
            }
            out.push(Out::Record(update));
        }
    }

    /// How much context is used, from the token counts of the last message.
    fn context(&self, message: &Value, out: &mut Vec<Out>) {
        let count = |key: &str| message["usage"][key].as_u64().unwrap_or_default();
        let used = count("input_tokens") + count("cache_read_input_tokens") + count("cache_creation_input_tokens") + count("output_tokens");
        if used > 0 {
            out.push(self.notice("context", json!({ "used": used })));
        }
    }

    fn tool(&mut self, block: &Value, parent: Option<&str>, out: &mut Vec<Out>) {
        let (Some(id), Some(name)) = (block["id"].as_str(), block["name"].as_str()) else { return };
        let input = &block["input"];
        self.tools.insert(id.to_owned(), (name.to_owned(), input.clone(), parent.map(str::to_owned)));
        if let Some(plan) = self.plan(id, name, input) {
            if parent.is_none() {
                self.both(out, plan);
            }
            return;
        }
        // Its question appears as a card, so it needs no step of its own.
        if name == "AskUserQuestion" {
            return;
        }
        let mut call = describe(name, input);
        call["sessionUpdate"] = "tool_call".into();
        call["toolCallId"] = id.into();
        self.both(out, owned(call, parent));
        if is_agent(name) {
            let started = json!({
                "agentId": id,
                "title": input["description"].as_str().unwrap_or("Subagent"),
                "task": input["prompt"],
                "profile": input["subagent_type"],
                "model": input["model"],
                "isBackground": input["run_in_background"] == true,
            });
            self.both(out, owned(marker(id, "in_progress", "subagent_started", started), parent));
        }
    }

    /// Claude's task list, whether written as a whole or one by one.
    fn plan(&mut self, id: &str, name: &str, input: &Value) -> Option<Value> {
        match name {
            "TodoWrite" => {
                self.todos = input["todos"].as_array()?.iter().map(|t| (String::new(), entry(&t["content"], &t["status"]))).collect();
            }
            // The task's ID only becomes known from the tool result; until then the `tool_use` ID is used.
            "TaskCreate" => self.todos.push((id.to_owned(), entry(&input["subject"], &"pending".into()))),
            "TaskUpdate" => {
                let task = text_of(&input["taskId"]);
                let at = self.todos.iter().position(|(key, _)| *key == task)?;
                if input["status"] == "deleted" {
                    self.todos.remove(at);
                } else {
                    if input["status"].is_string() {
                        self.todos[at].1["status"] = input["status"].clone();
                    }
                    if input["subject"].is_string() {
                        self.todos[at].1["content"] = input["subject"].clone();
                    }
                }
            }
            "TaskList" | "TaskGet" => {}
            // The app's own tool, for versions of Claude Code without a task list.
            "mcp__app__set_steps" => {
                self.todos = input["steps"].as_array()?.iter().map(|t| (String::new(), entry(&t["text"], &t["status"]))).collect();
                let entries: Vec<_> = self.todos.iter().map(|(_, entry)| entry.clone()).collect();
                return Some(json!({ "sessionUpdate": "plan", "entries": entries, "intro": input["intro"] }));
            }
            _ => return None,
        }
        let entries: Vec<_> = self.todos.iter().map(|(_, entry)| entry.clone()).collect();
        Some(json!({ "sessionUpdate": "plan", "entries": entries }))
    }

    /// Tool results arrive as `user` messages.
    fn results(&mut self, message: &Value, out: &mut Vec<Out>) {
        let parent = message["parent_tool_use_id"].as_str();
        let extra = &message["tool_use_result"];
        for block in message["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
            let Some(id) = block["tool_use_id"].as_str() else { continue };
            self.order.retain(|(open, ..)| open != id);
            let Some((name, input, _)) = self.tools.remove(id) else { continue };
            let failed = block["is_error"] == true;
            if self.edited.remove(id) {
                self.both(out, owned(json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "rawInput": input }), parent));
            }
            if name == "TaskCreate" {
                // Without separate details, the number is only in the sentence: "Task #3 created …".
                let task = match text_of(&extra["task"]["id"]) {
                    id if id.is_empty() => output(&block["content"]).split_once('#').map(|(_, rest)| rest.chars().take_while(char::is_ascii_digit).collect()).unwrap_or_default(),
                    id => id,
                };
                if let Some(todo) = self.todos.iter_mut().find(|(key, _)| key == id && !task.is_empty()) {
                    todo.0 = task;
                }
            }
            if matches!(name.as_str(), "TodoWrite" | "TaskCreate" | "TaskUpdate" | "TaskList" | "TaskGet" | "AskUserQuestion" | "mcp__app__set_steps") {
                continue;
            }
            // A subagent's result for Claude is wrapped in internal notes; the report itself is in `tool_use_result`.
            let report = is_agent(&name).then(|| output(&extra["content"])).filter(|text| !text.is_empty());
            let text = report.unwrap_or_else(|| output(&block["content"]));
            // A command moved to the background is not finished; its end arrives as `task_notification`.
            // Inside a subagent, and for `Monitor`, only `task_started` told that it runs there.
            if self.tasks.values().any(|(tool, agent, _)| tool == id && !agent) {
                continue;
            }
            if let Some(task) = extra["backgroundTaskId"].as_str() {
                self.background(out, task, id, &input, parent);
                continue;
            }
            // What the main agent tells a subagent belongs in the conversation of that subagent too.
            if let Some(text) = input["message"].as_str().filter(|_| name == "SendMessage" && !failed && extra["success"] != false) {
                let task = extra["resumedAgentId"].as_str().or(input["to"].as_str()).unwrap_or_default();
                if self.agents.contains(task) {
                    self.both(out, marker(task, "in_progress", "subagent_message", json!({ "agentId": task, "taskId": task, "message": text })));
                }
            }
            let mut update = json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": if failed { "failed" } else { "completed" } });
            if let Some(diff) = (!failed).then(|| full_diff(&name, &input, extra)).flatten() {
                update["content"] = json!([diff]);
            } else if !matches!(name.as_str(), "Edit" | "Write" | "MultiEdit" | "NotebookEdit") || failed {
                update["content"] = json!([{ "type": "content", "content": { "type": "text", "text": text } }]);
            }
            self.both(out, owned(update, parent));
            let launched = extra["status"] == "async_launched" || extra["isAsync"] == true;
            if is_agent(&name) {
                if launched {
                    let task = extra["agentId"].as_str().or(extra["taskId"].as_str()).unwrap_or(id);
                    self.tasks.insert(task.to_owned(), (id.to_owned(), true, None));
                    out.push(self.notice("agent_task", json!({ "agent": id, "task": task })));
                } else {
                    let summary = json!({ "agentId": id, "success": !failed, "summary": text });
                    self.both(out, owned(marker(id, "completed", "subagent_completed", summary), parent));
                }
            }
        }
    }

    /// The step `tool` goes on in the background as `task`.
    fn background(&mut self, out: &mut Vec<Out>, task: &str, tool: &str, input: &Value, parent: Option<&str>) {
        self.tasks.insert(task.to_owned(), (tool.to_owned(), false, parent.map(str::to_owned)));
        let meta = json!({
            "cognition.ai/background": true,
            "cognition.ai/backgroundShellId": task,
            "cognition.ai/backgroundCommand": input["command"],
        });
        self.both(out, owned(json!({ "sessionUpdate": "tool_call_update", "toolCallId": tool, "status": "in_progress", "_meta": meta }), parent));
    }

    fn system(&mut self, message: &Value, out: &mut Vec<Out>) {
        match message["subtype"].as_str().unwrap_or_default() {
            "status" => {
                if let Some(mode) = message["permissionMode"].as_str() {
                    out.push(self.notice("mode", json!({ "mode": mode })));
                }
            }
            "session_state_changed" => {
                if message["state"] == "running" {
                    self.begin(out);
                }
            }
            "commands_changed" => out.push(self.update(commands(&message["commands"]))),
            "task_started" => {
                let (Some(task), Some(tool)) = (message["task_id"].as_str(), message["tool_use_id"].as_str()) else { return };
                if message["task_type"] == "local_agent" {
                    // A subagent that is waited for ends through its tool result.
                    let background = message["is_backgrounded"] != false;
                    if background {
                        self.tasks.insert(task.to_owned(), (tool.to_owned(), true, None));
                    }
                    self.agents.insert(task.to_owned());
                    // One that goes on after it was done keeps its task ID, but `tool` is then the message that woke it.
                    self.both(out, marker(tool, "in_progress", "subagent_task", json!({ "agentId": tool, "taskId": task, "isBackground": background })));
                } else if message["is_backgrounded"] == true {
                    if let Some((_, input, parent)) = self.tools.get(tool).cloned() {
                        self.background(out, task, tool, &input, parent.as_deref());
                    }
                }
            }
            "task_notification" => {
                let Some((tool, agent, parent)) = message["task_id"].as_str().and_then(|id| self.tasks.remove(id)) else { return };
                let good = message["status"] == "completed";
                let update = if agent {
                    marker(&tool, "completed", "subagent_completed", json!({ "agentId": tool, "taskId": message["task_id"], "success": good, "summary": message["summary"] }))
                } else {
                    json!({
                        "sessionUpdate": "tool_call_update", "toolCallId": tool, "status": if good { "completed" } else { "failed" },
                        "content": [{ "type": "content", "content": { "type": "text", "text": message["summary"] } }],
                        "_meta": { "terminal_exit": { "exit_code": if good { json!(0) } else if message["status"] == "failed" { json!(1) } else { Value::Null } } },
                    })
                };
                self.both(out, owned(update, parent.as_deref()));
            }
            "local_command_output" => self.both(out, chunk("agent_message_chunk", &message["content"])),
            "compact_boundary" => out.push(self.notice("compacted", json!({}))),
            "api_retry" => out.push(self.notice("retry", json!({ "attempt": message["attempt"], "max": message["max_retries"], "error": message["error"] }))),
            _ => {}
        }
    }

    fn result(&mut self, message: &Value, out: &mut Vec<Out>) {
        // A message still waiting in line is answered in the next turn.
        if message["queued_turn_count"].as_u64().unwrap_or_default() > 0 {
            return;
        }
        let window = message["modelUsage"].as_object().into_iter().flatten().filter_map(|(_, m)| m["contextWindow"].as_u64()).max();
        out.push(self.notice("cost", json!({ "total": message["total_cost_usd"], "window": window })));
        self.running = false;
        self.order.clear();
        self.writing = None;
        self.streamed.clear();
        let stopped = std::mem::take(&mut self.interrupted);
        out.push(Out::Record(json!({ "sessionUpdate": "turn_end", "leaf": self.leaf })));
        out.push(self.notice("turn", json!({ "running": false })));
        let failed = message["is_error"] == true || message["subtype"] != "success";
        out.push(Out::Done(if stopped {
            Ok("cancelled".into())
        } else if message["subtype"] == "error_max_turns" {
            Ok("max_turn_requests".into())
        } else if failed {
            let errors: Vec<_> = message["errors"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            let text = message["result"].as_str().filter(|t| !t.is_empty()).map(str::to_owned).unwrap_or_else(|| errors.join("\n"));
            Err(if text.is_empty() { "Claude stopped with an error".into() } else { text })
        } else if message["stop_reason"] == "refusal" {
            Ok("refusal".into())
        } else {
            Ok("end_turn".into())
        }));
    }

    fn request(&mut self, message: &Value, out: &mut Vec<Out>) {
        let Some(id) = message["request_id"].as_str() else { return };
        let request = &message["request"];
        let input = &request["input"];
        match request["subtype"].as_str() {
            Some("can_use_tool") if request["tool_name"] == "AskUserQuestion" => {
                self.asks.insert(id.to_owned(), Ask::Question { input: input.clone() });
                out.push(self.question(id, "", question_form(input)));
            }
            Some("elicitation") => {
                self.asks.insert(id.to_owned(), Ask::Form);
                out.push(self.question(id, request["message"].as_str().unwrap_or_default(), request["requested_schema"].clone()));
            }
            Some("can_use_tool") => {
                let name = request["tool_name"].as_str().unwrap_or("a tool");
                let suggestions = request["permission_suggestions"].clone();
                let mut options = vec![json!({ "optionId": "allow_once", "name": "Allow once", "kind": "allow_once" })];
                if suggestions.as_array().is_some_and(|s| !s.is_empty()) && request["suppress_always_allow_rule"] != true {
                    options.push(json!({ "optionId": "allow_always", "name": format!("Allow and don't ask again: {}", rules(&suggestions)), "kind": "allow_always" }));
                }
                options.push(json!({ "optionId": "reject_once", "name": "Deny", "kind": "reject_once" }));
                let mut call = describe(name, input);
                call["toolCallId"] = request["tool_use_id"].clone();
                if name == "ExitPlanMode" {
                    call["title"] = "start working on this plan".into();
                    call["_meta"] = json!({ "plan": input["plan"] });
                } else if let Some(command) = input["command"].as_str() {
                    call["_meta"] = json!({ "cognition.ai/editableCommand": command });
                }
                self.asks.insert(id.to_owned(), Ask::Tool { call: request["tool_use_id"].as_str().unwrap_or_default().to_owned(), input: input.clone(), suggestions });
                out.push(Out::Event(Event::Permission { id: id.into(), params: json!({ "sessionId": self.session, "toolCall": call, "options": options }) }));
            }
            _ => {}
        }
    }

    fn question(&self, id: &str, message: &str, schema: Value) -> Out {
        let params = json!({ "mode": "form", "sessionId": self.session, "message": message, "requestedSchema": schema });
        Out::Event(Event::Question { id: id.into(), params })
    }

    /// The reply to a permission request. No `option` means canceled; `command` replaces the command that will run.
    pub fn permission_reply(&mut self, id: &str, option: Option<&str>, command: Option<String>) -> Option<Value> {
        let Some(Ask::Tool { call, mut input, suggestions }) = self.asks.remove(id) else { return None };
        if let Some(command) = command {
            input["command"] = command.into();
            // The step must show what really ran, and Claude's description belongs to the old command.
            let mut shown = input.clone();
            shown.as_object_mut().map(|fields| fields.remove("description"));
            if let Some((_, known, _)) = self.tools.get_mut(&call) {
                known.clone_from(&shown);
                self.edited.insert(call);
            }
        }
        Some(match option {
            Some("allow_once") => json!({ "behavior": "allow", "updatedInput": input }),
            Some("allow_always") => json!({ "behavior": "allow", "updatedInput": input, "updatedPermissions": suggestions }),
            Some(_) => json!({ "behavior": "deny", "message": "The user denied this." }),
            None => json!({ "behavior": "deny", "message": "The user stopped this.", "interrupt": true }),
        })
    }

    /// The reply to a question, from the ACP answer `{ action, content }`.
    pub fn question_reply(&mut self, id: &str, answer: &Value) -> Option<Value> {
        let accepted = answer["action"] == "accept";
        Some(match self.asks.remove(id)? {
            Ask::Form => json!({ "action": answer["action"], "content": answer["content"] }),
            Ask::Question { mut input } if accepted => {
                input["answers"] = answers(&input, &answer["content"]);
                json!({ "behavior": "allow", "updatedInput": input })
            }
            _ if answer["action"] == "decline" => json!({ "behavior": "deny", "message": "The user did not choose an option. If they answered in a message of their own, it follows now; otherwise go on without it, or ask in plain text." }),
            _ => json!({ "behavior": "deny", "message": "The user stopped this.", "interrupt": true }),
        })
    }
}

/// Helper messages from Claude Code itself, which the user never wrote.
const INTERNAL: [&str; 9] = [
    "system-reminder", "task-notification", "agent-message", "artifact-view-context", "local-command-caveat", "local-command-stdout", "local-command-stderr", "bash-stdout", "bash-stderr",
];

/// What the user really wrote, or `None`.
pub fn said(text: &str) -> Option<String> {
    let between = |tag: &str| text.split_once(&format!("<{tag}>"))?.1.split_once(&format!("</{tag}>")).map(|(inside, _)| inside.trim());
    if let Some(name) = between("command-name") {
        return Some(format!("{name} {}", between("command-args").unwrap_or_default()).trim().to_owned());
    }
    let mut text = text.to_owned();
    for tag in INTERNAL {
        let end = format!("</{tag}>");
        while let Some(from) = text.find(&format!("<{tag}")) {
            let Some(length) = text[from..].find(&end) else { break };
            text.replace_range(from..from + length + end.len(), "");
        }
    }
    let text = text.trim();
    (!text.is_empty() && !text.starts_with("[Request interrupted")).then(|| text.to_owned())
}

/// A stored conversation from the Agent SDK, turned into the same record as conversations in this app.
pub fn replay(messages: &[Value]) -> Vec<Value> {
    let mut all = Translator::default();
    let (mut out, mut open) = (Vec::new(), false);
    for message in messages.iter().filter(|m| m["parent_tool_use_id"].is_null() && m["is_meta"] != true) {
        if message["isCompactSummary"] == true {
            out.push(chunk("agent_message_chunk", &"*Claude summarized the messages before this point, so they are not shown here.*".into()));
            continue;
        }
        let content = &message["message"]["content"];
        let blocks = match content {
            Value::String(text) => vec![json!({ "type": "text", "text": text })],
            other => other.as_array().cloned().unwrap_or_default(),
        };
        let results = blocks.iter().any(|b| b["type"] == "tool_result");
        if message["type"] == "user" && !results {
            let shown: Vec<_> = blocks
                .iter()
                .filter_map(|b| match b["type"].as_str()? {
                    "text" => said(b["text"].as_str()?).map(|text| json!({ "type": "text", "text": text })),
                    "image" => Some(json!({ "type": "image", "mimeType": b["source"]["media_type"], "data": b["source"]["data"] })),
                    _ => None,
                })
                .collect();
            if shown.is_empty() {
                continue;
            }
            if std::mem::replace(&mut open, true) {
                out.push(json!({ "sessionUpdate": "turn_end", "leaf": all.leaf }));
            }
            out.extend(shown.into_iter().map(|block| json!({ "sessionUpdate": "user_message_chunk", "content": block, "_meta": { "cognition.ai/clientMessageId": message["uuid"] } })));
            continue;
        }
        out.extend(all.feed(message.clone()).into_iter().filter_map(|o| if let Out::Record(update) = o { Some(update) } else { None }));
    }
    if open {
        out.push(json!({ "sessionUpdate": "turn_end", "leaf": all.leaf }));
    }
    out
}

fn is_agent(name: &str) -> bool {
    matches!(name, "Agent" | "Task")
}

fn chunk(kind: &str, text: &Value) -> Value {
    json!({ "sessionUpdate": kind, "content": { "type": "text", "text": text } })
}

/// Marks updates that belong to a subagent.
fn owned(mut update: Value, parent: Option<&str>) -> Value {
    if let Some(parent) = parent {
        update["_meta"]["cognition.ai/subagent_context"] = json!({ "parentAgentId": parent });
    }
    update
}

fn marker(id: &str, status: &str, name: &str, value: Value) -> Value {
    let mut meta = serde_json::Map::new();
    meta.insert(format!("cognition.ai/{name}"), value);
    json!({ "sessionUpdate": "tool_call_update", "toolCallId": id, "status": status, "_meta": meta })
}

fn entry(content: &Value, status: &Value) -> Value {
    json!({ "content": content, "status": status })
}

fn text_of(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn first_word(command: &str) -> &str {
    command.split_whitespace().next().unwrap_or("a command")
}

/// Title, kind and content of one step, with the kinds ACP uses.
fn describe(name: &str, input: &Value) -> Value {
    let path = input["file_path"].as_str().or(input["notebook_path"].as_str());
    let diff = |old: Option<&Value>, new: &Value| {
        let mut diff = json!({ "type": "diff", "path": path, "newText": new });
        if let Some(old) = old {
            diff["oldText"] = old.clone();
        }
        json!([diff])
    };
    let mut call = match name {
        "Bash" | "PowerShell" => json!({ "title": format!("Ran {}", first_word(input["command"].as_str().unwrap_or_default())), "kind": "execute" }),
        "Read" => json!({ "title": "Read file", "kind": "read" }),
        "Write" => json!({ "title": "Write file", "kind": "edit", "content": diff(None, &input["content"]) }),
        "Edit" => json!({ "title": "Edit file", "kind": "edit", "content": diff(Some(&input["old_string"]), &input["new_string"]) }),
        "MultiEdit" | "NotebookEdit" => json!({ "title": "Edit file", "kind": "edit" }),
        "Glob" | "Grep" => json!({ "title": format!("Searched for {}", input["pattern"].as_str().unwrap_or("files")), "kind": "search" }),
        "WebSearch" => json!({ "title": format!("Searched the web for {}", input["query"].as_str().unwrap_or_default()), "kind": "fetch" }),
        "WebFetch" => json!({ "title": format!("Read {}", input["url"].as_str().unwrap_or("a page")), "kind": "fetch" }),
        "Agent" | "Task" => json!({ "title": format!("Ran subagent {}", input["description"].as_str().unwrap_or_default()), "kind": "other" }),
        "Skill" => json!({ "title": format!("Used skill {}", input["skill"].as_str().unwrap_or_default()), "kind": "other" }),
        "ExitPlanMode" => json!({ "title": "Proposed a plan", "kind": "other" }),
        _ => match name.strip_prefix("mcp__").and_then(|rest| rest.split_once("__")) {
            Some((server, tool)) => json!({ "title": format!("Used {tool} from {server}"), "kind": "other" }),
            None => json!({ "title": format!("Used {name}"), "kind": "other" }),
        },
    };
    call["rawInput"] = input.clone();
    if let Some(path) = path {
        call["locations"] = json!([{ "path": path }]);
    }
    call
}

/// The file's content before and after, when Claude includes the original.
fn full_diff(name: &str, input: &Value, extra: &Value) -> Option<Value> {
    let path = input["file_path"].as_str()?;
    let before = &extra["originalFile"];
    let after = match name {
        "Write" => input["content"].as_str()?.to_owned(),
        "Edit" => {
            let (old, new) = (input["old_string"].as_str()?, input["new_string"].as_str()?);
            let text = before.as_str()?;
            if input["replace_all"] == true { text.replace(old, new) } else { text.replacen(old, new, 1) }
        }
        _ => return None,
    };
    let mut diff = json!({ "type": "diff", "path": path, "newText": after });
    if before.is_string() {
        diff["oldText"] = before.clone();
    }
    Some(diff)
}

fn output(content: &Value) -> String {
    let text = match content {
        Value::String(text) => text.clone(),
        Value::Array(blocks) => blocks
            .iter()
            .map(|b| b["text"].as_str().map(str::to_owned).unwrap_or_else(|| format!("[{}]", b["type"].as_str().unwrap_or("content"))))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    };
    if text.len() <= MAX_OUTPUT {
        return text;
    }
    let mut from = text.len() - MAX_OUTPUT;
    while !text.is_char_boundary(from) {
        from += 1;
    }
    format!("… {}", &text[from..])
}

/// The rules that are added when the user picks "don't ask again".
fn rules(suggestions: &Value) -> String {
    let names: Vec<_> = suggestions
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|s| match s["type"].as_str() {
            Some("setMode") => vec![format!("switch to {}", s["mode"].as_str().unwrap_or("another mode"))],
            Some("addDirectories") => s["directories"].as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_owned).collect(),
            _ => s["rules"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|r| match r["ruleContent"].as_str() {
                    Some(content) => format!("{}({content})", r["toolName"].as_str().unwrap_or_default()),
                    None => r["toolName"].as_str().unwrap_or_default().to_owned(),
                })
                .collect(),
        })
        .collect();
    names.join(", ")
}

const OTHER: &str = "__other";

/// Claude's question as a form, with an "Other" choice that takes the user's own words.
fn question_form(input: &Value) -> Value {
    let mut fields = serde_json::Map::new();
    let mut required = Vec::new();
    for (i, q) in input["questions"].as_array().into_iter().flatten().enumerate() {
        let mut options: Vec<_> = q["options"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|o| json!({ "const": o["label"], "title": o["label"], "description": o["description"] }))
            .collect();
        options.push(json!({ "const": OTHER, "title": "Other", "description": "Write your own answer below" }));
        let head = json!({ "title": q["header"], "description": q["question"] });
        let mut field = head;
        if q["multiSelect"] == true {
            field["type"] = "array".into();
            field["minItems"] = 1.into();
            field["items"] = json!({ "anyOf": options });
        } else {
            field["type"] = "string".into();
            field["oneOf"] = options.into();
        }
        fields.insert(format!("q{i}"), field);
        fields.insert(format!("q{i}_other"), json!({ "type": "string", "title": "Your own answer, if you chose Other" }));
        required.push(format!("q{i}"));
    }
    json!({ "type": "object", "properties": fields, "required": required })
}

fn answers(input: &Value, content: &Value) -> Value {
    let mut answers = serde_json::Map::new();
    for (i, q) in input["questions"].as_array().into_iter().flatten().enumerate() {
        let own = content[format!("q{i}_other")].as_str().unwrap_or_default();
        let name = |v: &Value| match v.as_str() {
            Some(OTHER) => if own.is_empty() { "Other".to_owned() } else { own.to_owned() },
            other => other.unwrap_or_default().to_owned(),
        };
        let chosen = &content[format!("q{i}")];
        let text = match chosen {
            Value::Array(list) => list.iter().map(name).collect::<Vec<_>>().join(", "),
            one => name(one),
        };
        answers.insert(q["question"].as_str().unwrap_or_default().to_owned(), text.into());
    }
    answers.into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assistant_images_are_shown_and_kept() {
        let mut t = Translator::new("s");
        let image = json!({ "type": "image", "source": { "media_type": "image/webp", "data": "AQID" } });
        let out = t.feed(json!({ "type": "assistant", "message": { "content": [image] } }));
        let expected = json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "image", "mimeType": "image/webp", "data": "AQID" } });
        assert!(out.iter().any(|o| matches!(o, Out::Record(u) if u == &expected)));
        assert!(out.iter().any(|o| matches!(o, Out::Event(Event::Update(p)) if p["update"] == expected)));
    }

    #[test]
    fn a_note_between_two_steps_is_not_hidden_as_a_thought() {
        let mut t = Translator::new("s");
        let event = |event: Value| json!({ "type": "stream_event", "parent_tool_use_id": null, "event": event });
        t.feed(event(json!({ "type": "message_start", "message": { "id": "m1" } })));
        let mut block = |text: &str, wait: u64| {
            let mut outs = t.feed(event(json!({ "type": "content_block_start", "content_block": { "type": "thinking", "thinking": "" } })));
            std::thread::sleep(Duration::from_millis(wait));
            outs.extend(t.feed(event(json!({ "type": "content_block_delta", "delta": { "type": "thinking_delta", "thinking": text } }))));
            outs.extend(t.feed(json!({ "type": "assistant", "parent_tool_use_id": null, "message": { "id": "m1", "content": [{ "type": "thinking", "thinking": text }] } })));
            outs.extend(t.feed(event(json!({ "type": "content_block_stop" }))));
            outs.into_iter().filter_map(|out| match out {
                Out::Event(Event::Update(params)) => Some(format!("shown {} {}", params["update"]["sessionUpdate"].as_str()?, params["update"]["content"]["text"].as_str()?)),
                Out::Record(update) => Some(format!("kept {} {}", update["sessionUpdate"].as_str()?, update["content"]["text"].as_str()?)),
                _ => None,
            }).collect::<Vec<_>>()
        };
        assert_eq!(block("Let me see", 120), ["shown agent_thought_chunk Let me see", "kept agent_thought_chunk Let me see"]);
        assert_eq!(block("Hi! Still at it.", 0), ["shown agent_message_chunk Hi! Still at it.", "kept agent_message_chunk Hi! Still at it."]);
    }
}
