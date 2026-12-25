//! Tools with which Devin ends its turn and continues later in the same conversation. Claude does this by itself.
//! They run nothing: commands stay with Devin's own shell, where the user's permission rules apply.

use crate::relay::tool;
use serde_json::{Value, json};

pub const SERVER: &str = "wake";

pub const GUIDE: &str = "You can stop now and continue later in this same conversation: All in One Code wakes you up. \
Rule for everything that may take longer than about 20 seconds, such as builds, test runs, installs, downloads, containers and servers: run it in the background (exec with timeout 0), say in one sentence what you are waiting for, and end your turn right away. When it ends you get its result as a message and go on with the task by yourself. Do not wait for it with get_output, read_subagent, sleep or a long timeout: that keeps the user from writing to you. Do not start it with nohup, Start-Process or a trailing & either, and do not leave it running inside a subagent: then nobody sees it or is told when it ends. Never tell the user that you cannot wake up by yourself. \
To go on earlier, while it still runs, use monitor on a log file. Use after when only time has to pass. \
Rule for anything you wait for on a web page, also one you opened with ego-browser: call when_page_changes and end your turn (with until if only certain outcomes matter, such as passed or failed), instead of looking again and again with a script, a loop or sleep. You are told when the page changes and when it cannot be watched any longer, so do not set a second check to see whether it still works. Only if when_page_changes answered with an error, or the page does not show what you wait for, look repeatedly yourself: with one script in the background that ends as soon as it happened, so that you are woken then. \
Use workflow when a task falls into several parts for separate helpers. To go on with one subagent, call run_subagent with resume set to its agent id instead of starting a new one. \
Use notify_user only for what the user asked to be told, or must know now.";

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
            "monitor",
            "Watch a text file, such as the log of a server, container or build, and continue by yourself each time matching lines are added to it, while the command goes on. Start the command in the background with its output in a file first, for example `docker logs -f web > web.log 2>&1` or `npm run dev > dev.log 2>&1`, then call this and end your turn. You get the new lines as a message, several at once when they come close together. It goes on until you call stop_monitor, the user stops it, or the app closes.",
            json!({
                "file": { "type": "string", "description": "The file, in the project or as a full path. It may not exist yet" },
                "pattern": { "type": "string", "description": "Regular expression, upper and lower case count as the same. Only matching lines wake you up. Leave it out only for files that rarely change. Cover failures too, for example ready|listening|error|failed|exited" },
                "note": { "type": "string", "description": "What to do then, in one or two sentences" }
            }),
            &["file", "note"],
            true
        ),
        tool("stop_monitor", "Stop watching a file, or all of them.", json!({ "file": { "type": "string", "description": "The file as you gave it to monitor. Leave it out to stop all" } }), &[], true),
        tool(
            "notify_user",
            "Show the user a Windows notification with a sound, also when they are not looking at the app. Use it when they asked to be told about something, or for something they must know now. The end of your turn and questions about permission are already announced, so do not use it for those.",
            json!({ "title": { "type": "string", "description": "What happened, in a few words" }, "text": { "type": "string", "description": "One sentence with what matters" } }),
            &["title"],
            true
        ),
        tool(
            "workflow",
            "Run a plan of several steps with separate helpers of your own kind, each with a fresh context, and continue by yourself when all of it is done. Steps without `after` start together; a step with `after` gets the results of those steps. Steps that change files run one at a time. Use it for work that falls into independent parts, such as reviewing many modules or research from several sides, not for one simple task. The user is asked first and sees every helper. End your turn after calling it.",
            json!({
                "title": { "type": "string", "description": "A few words that name the plan" },
                "steps": {
                    "type": "array", "minItems": 2, "maxItems": 12,
                    "items": {
                        "type": "object",
                        "properties": {
                            "id": { "type": "string", "description": "Short name, used in `after`" },
                            "title": { "type": "string", "description": "A few words" },
                            "task": { "type": "string", "description": "Everything the helper needs to know: it does not see this conversation. Say what to give back" },
                            "after": { "type": "array", "items": { "type": "string" }, "description": "Ids of steps whose results this step needs" },
                            "changes": { "type": "boolean", "description": "true when it may change files. Otherwise it only reads" }
                        },
                        "required": ["id", "title", "task"]
                    }
                },
                "note": { "type": "string", "description": "What to do with the results, in one or two sentences" }
            }),
            &["title", "steps", "note"],
            true
        ),
        tool(
            "when_page_changes",
            "Continue by yourself when the text of a web page changes, for example a new message in a chat or inbox. The app opens the page in ego lite, the user's own browser with their sign-ins, in a tab of its own, and only reads it. Call it, then end your turn. You get one message with the new text at the first change; call it again with the same url and selector to go on watching, and nothing in between is missed. The answer shows the text that is there now, so check that it is the right page and not a sign-in page. It only works while the app stays open.",
            json!({
                "url": { "type": "string", "description": "Full address of the page, starting with http:// or https://" },
                "until": { "type": "string", "description": "Only wake you when the text of the page matches this, so that steps in between do not cost turns, for example \"passed|failed|error\". A regular expression without regard to case. Include every way it can end, also the bad ones, and nothing that is already on the page" },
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
