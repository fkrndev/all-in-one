//! Tools with which Devin ends its turn and continues later in the same conversation. Claude does this by itself.
//! They run nothing: commands stay with Devin's own shell, where the user's permission rules apply.

use crate::relay::tool;
use serde_json::{Value, json};

pub const SERVER: &str = "wake";

pub const GUIDE: &str = "You can stop now and continue later in this same conversation: All in One Code wakes you up. \
Use it whenever something takes a while or the user wants you to go on after something finishes. Start the command or subagent in the background, call when_done, tell the user what you are waiting for, and end your turn. \
Use when_page_changes to go on when something new appears on a web page, such as a message or a finished build. Use after when only time has to pass. Never poll or sleep in the foreground, and never tell the user that you cannot wake up by yourself.";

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
        tool(
            "when_page_changes",
            "Continue by yourself when the text of a web page changes, for example a new message in a chat or inbox. The app opens the page in ego lite, the user's own browser with their sign-ins, in a tab of its own, and only reads it. Call it, then end your turn. You get one message with the new text at the first change; call it again with the same url and selector to go on watching, and nothing in between is missed. The answer shows the text that is there now, so check that it is the right page and not a sign-in page. The user is asked once per site. It only works while the app stays open.",
            json!({
                "url": { "type": "string", "description": "Full address of the page, starting with http:// or https://" },
                "selector": { "type": "string", "description": "CSS selector of the part to watch. Without it the whole page counts, also clocks and counters, so name the part that matters if you can" },
                "note": { "type": "string", "description": "What to do when it changes, in one or two sentences" },
                "every": { "type": "integer", "minimum": 5, "maximum": 3600, "description": "Seconds between two looks. Default 10, or 60 with reload" },
                "reload": { "type": "boolean", "description": "Load the page again before each look, for pages that do not update by themselves" }
            }),
            &["url", "note"],
            true
        ),
    ])
}
