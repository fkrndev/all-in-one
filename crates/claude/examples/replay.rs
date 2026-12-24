//! Plays recorded raw Claude messages through the translator: `cargo run -p claude --example replay -- recording.jsonl`.
//! Each line holds one CLI message, directly or under the key `m`.
use claude::translate::{Out, Translator};
use serde_json::Value;

fn main() {
    let path = std::env::args().nth(1).expect("path of the recording");
    let mut translator = Translator::new("replay");
    for line in std::fs::read_to_string(path).expect("readable").lines() {
        let mut message: Value = serde_json::from_str(line).expect("JSON");
        if let Some(inner) = message.get_mut("m") {
            message = inner.take();
        }
        if message.get("SEND").is_some() {
            continue;
        }
        for out in translator.feed(message) {
            match out {
                Out::Event(event) => println!("{event:?}"),
                Out::Record(update) => println!("NOTE {update}"),
                Out::Done(result) => println!("FINISHED {result:?}"),
            }
        }
    }
}
