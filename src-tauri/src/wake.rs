//! Tools with which Devin ends its turn and continues later in the same conversation. Claude does this by itself.
//! They run nothing: commands stay with Devin's own shell, where the user's permission rules apply.

use crate::relay::tool;
use serde_json::{Value, json};

pub const SERVER: &str = "wake";

pub const GUIDE: &str = "You can stop now and continue later in this same conversation: All in One Code wakes you up. \
Use it whenever something takes a while or the user wants you to go on after something finishes. Start the command or subagent in the background, call when_done, tell the user what you are waiting for, and end your turn. \
Use after when only time has to pass. Never poll or sleep in the foreground, and never tell the user that you cannot wake up by yourself.";

pub fn tools() -> Value {
    json!([
        tool(
            "when_done",
            "Continue by yourself when your background work ends. Call it after you started a command or subagent in the background, then end your turn. When it ends, you get a message with its result in this same conversation, without the user having to write anything.",
            json!({}),
            &[],
            true
        ),
        tool(
            "after",
            "Continue by yourself after some time. Call it, then end your turn. When the time has passed, you get your note back as a message in this same conversation, without the user having to write anything. It only works while the app stays open.",
            json!({
                "seconds": { "type": "integer", "minimum": 5, "maximum": 86400, "description": "How long to wait" },
                "note": { "type": "string", "description": "What to do then, in one or two sentences" }
            }),
            &["seconds", "note"],
            true
        ),
    ])
}
