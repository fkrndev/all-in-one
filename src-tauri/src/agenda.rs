//! Tools for proposing scheduled tasks. Agents only propose: the user sees, changes and saves them.

use crate::relay::tool;
use serde_json::{Value, json};

pub const SERVER: &str = "schedule";

pub const GUIDE: &str = "Scheduled tasks of the user in All in One Code. At the chosen time the app starts a new session in this project and sends the saved message to the chosen agent. \
Use these tools only when the user asks for something to be done later or regularly. You only propose: the user sees every proposal in a form, can change it, and decides. \
Call list first; it also tells you the current local time.";

pub fn tools() -> Value {
    let text = |what: &str| json!({ "type": "string", "description": what });
    let choice = |what: &str, values: &[&str]| json!({ "type": "string", "enum": values, "description": what });
    let id = text("The task id from list");
    json!([
        tool("list", "The scheduled tasks of this project, and the current local date and time.", json!({}), &[], true),
        tool("propose", "Propose a new scheduled task, or a change to an existing one when you give its id. The user approves it in a form.", json!({
            "id": id, "name": text("A few words that name the task"),
            "message": text("The complete message to send at each run. The new session knows nothing about this conversation, so include everything it needs"),
            "repeat": choice("How often it runs. manual means only when the user presses Run now; issue and pull mean each time one is opened on GitHub, whose number, title and address are then added to the message", &["once", "hourly", "daily", "weekdays", "weekly", "manual", "issue", "pull"]),
            "time": text("Local time as HH:MM in 24-hour form. For hourly only the minutes count"), "date": text("Local date as YYYY-MM-DD, for once"),
            "day": choice("The day, for weekly", &["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]),
            "steps": { "type": "array", "maxItems": 10, "description": "Further messages for the same session, each sent when the one before is done. Leave it out for a single message", "items": { "type": "object", "properties": { "message": text("The complete message"), "wait_for_user": { "type": "boolean", "description": "First wait until the user has looked at the result so far and presses Continue" } }, "required": ["message"] } },
            "same_session": { "type": "boolean", "description": "Continue in the same session at each run, so that it remembers the earlier ones. Without it, each run is a new session" },
            "agent": choice("Who does it. Leave it out for yourself", &["devin", "claude", "codex", "muse"]),
        }), &["name", "message", "repeat"], false),
        tool("remove", "Propose deleting a scheduled task. The user confirms it.", json!({ "id": id }), &["id"], false),
    ])
}
