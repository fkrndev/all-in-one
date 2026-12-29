//! Meta AI and Muse in WhatsApp. They answer in a format of their own, piece by piece, and both call themselves "Meta AI".

use serde_json::Value;
use whatsapp_rust::prelude::*;

/// The user can name their Muse, but WhatsApp only tells the phone that name.
const KNOWN: [(&str, &str); 3] = [("1807055946647697@bot", "Muse"), ("867051314767696@bot", "Meta AI"), ("13135550002@s.whatsapp.net", "Meta AI")];

pub fn is_bot(jid: &str) -> bool {
    jid.ends_with("@bot")
}

/// What to call a bot, as long as the user has given it no name.
pub fn name(jid: &str) -> Option<&'static str> {
    KNOWN.iter().find(|(known, _)| *known == jid).map(|(_, name)| *name)
}

/// The words of an answer. `None` when it has none that can be shown.
pub fn words(message: &wa::Message) -> Option<String> {
    let rich = message.rich_response_message.as_option()?;
    let mut out: Vec<String> = Vec::new();
    for part in &rich.submessages {
        if let Some(text) = &part.message_text { out.push(text.clone()); }
        if let Some(code) = part.code_metadata.as_option() {
            out.push(code.code_blocks.iter().filter_map(|x| x.code_content.as_deref()).collect());
        }
        if let Some(table) = part.table_metadata.as_option() {
            out.push(table.rows.iter().map(|row| row.items.join(" | ")).collect::<Vec<_>>().join("\n"));
        }
        if let Some(latex) = part.latex_metadata.as_option() { out.extend(latex.text.clone()); }
        if let Some(image) = part.image_metadata.as_option() { out.push(format!("[Picture] {}", image.image_text.as_deref().unwrap_or_default())); }
    }
    let text = tidy(&out);
    if !text.is_empty() {
        return Some(text);
    }
    // Newer answers carry everything as JSON instead.
    let data = rich.unified_response.as_option()?.data.as_ref()?;
    let mut out = Vec::new();
    gather(&serde_json::from_slice(data).ok()?, &mut out);
    Some(tidy(&out)).filter(|text| !text.is_empty())
}

fn tidy(parts: &[String]) -> String {
    let mut out: Vec<&str> = Vec::new();
    for part in parts.iter().map(|x| x.trim()).filter(|x| !x.is_empty()) {
        if out.last() != Some(&part) { out.push(part); }
    }
    out.join("\n\n")
}

/// Every text on the screen stands in a "primitive"; the rest is about how it looks.
fn gather(node: &Value, out: &mut Vec<String>) {
    match node {
        Value::Array(all) => all.iter().for_each(|x| gather(x, out)),
        Value::Object(all) => {
            if let Some(primitive) = all.get("primitive") {
                if let Some(text) = primitive["text"].as_str() { out.push(text.to_owned()); }
                if let Some(code) = primitive["code_blocks"].as_array() { out.push(code.iter().filter_map(|x| x["content"].as_str()).collect()); }
                if let Some(rows) = primitive["rows"].as_array() {
                    let cell = |x: &Value| x.as_str().or_else(|| x["text"].as_str()).unwrap_or_default().to_owned();
                    out.push(rows.iter().map(|row| row["cells"].as_array().or_else(|| row.as_array()).map(|cells| cells.iter().map(cell).collect::<Vec<_>>().join(" | ")).unwrap_or_default()).collect::<Vec<_>>().join("\n"));
                }
            } else {
                all.values().for_each(|x| gather(x, out));
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use whatsapp_rust::protobuf::MessageField;

    #[test]
    fn answers_are_read_in_both_forms() {
        let mut rich = wa::AIRichResponseMessage::default();
        let mut part = wa::AIRichResponseSubMessage::default();
        part.message_text = Some("Pagi. Ada apa?".into());
        rich.submessages = vec![part.clone(), part];
        let mut message = wa::Message::default();
        message.rich_response_message = MessageField::some(rich);
        assert_eq!(words(&message).as_deref(), Some("Pagi. Ada apa?"));

        let mut rich = wa::AIRichResponseMessage::default();
        let mut unified = wa::AIRichResponseUnifiedResponse::default();
        unified.data = Some(br#"{"response_id":"r","sections":[{"view_model":{"primitive":{"text":"**Halo**","__typename":"X"},"__typename":"Y"}},{"view_model":{"primitives":[{"primitive":{"language":"js","code_blocks":[{"content":"let a"},{"content":" = 1"}]}}]}}]}"#.to_vec());
        rich.unified_response = MessageField::some(unified);
        message.rich_response_message = MessageField::some(rich);
        assert_eq!(words(&message).as_deref(), Some("**Halo**\n\nlet a = 1"));
        assert!(words(&wa::Message::text("hi")).is_none());
        assert_eq!((name("1807055946647697@bot"), name("5@bot"), is_bot("5@bot")), (Some("Muse"), None, true));
    }
}
