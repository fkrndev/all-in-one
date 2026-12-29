//! Turns what WhatsApp delivers into the app's own record.

use crate::{Shared, bots};
use crate::book::{Message, Outcome, STATUS, Sure, is_group};
use serde_json::json;
use std::sync::Arc;
use whatsapp_rust::prelude::*;
use whatsapp_rust::wacore::types::events::{Event, InboundMessage, LazyHistorySync};
use whatsapp_rust::wacore::types::presence::ReceiptType;
use whatsapp_rust::{ChatActivity, protobuf, wacore};
use wacore::proto_helpers::MessageExt;

/// Stands for an answer of a bot that cannot be shown here.
const UNSEEN: &str = "(An answer that this app cannot show. Look at it on your phone.)";

/// A message in the app's words.
#[derive(Default, Debug)]
pub struct Said {
    pub kind: &'static str,
    pub text: String,
    pub file: String,
    pub quote: String,
}

pub fn encode(message: &wa::Message) -> Vec<u8> {
    protobuf::Message::encode_to_vec(message)
}
pub fn decode(raw: &[u8]) -> Outcome<wa::Message> {
    <wa::Message as protobuf::Message>::decode_from_slice(raw).map_err(|_| "The content of this message is no longer stored here.".into())
}

pub fn context(message: &wa::Message) -> Option<&wa::ContextInfo> {
    let m = message.get_base_message();
    macro_rules! first { ($($field:ident),*) => { $( if let Some(x) = m.$field.as_option() { return x.context_info.as_option(); } )* } }
    first!(extended_text_message, image_message, video_message, audio_message, document_message, sticker_message, location_message, contact_message, poll_creation_message, poll_creation_message_v3, event_message);
    None
}

/// `None` for what is not shown as a message of its own.
pub fn read(message: &wa::Message) -> Option<Said> {
    let m = message.get_base_message();
    let own = |text: &Option<String>| text.clone().unwrap_or_default();
    let quote = context(message).and_then(|c| c.stanza_id.clone()).unwrap_or_default();
    let said = |kind, text: String, file: String| Some(Said { kind, text, file, quote: quote.clone() });
    let end = |mime: &Option<String>, other: &str| mime.as_deref().and_then(|mime| mime.split(['/', ';']).nth(1)).map_or(other, |end| match end { "jpeg" => "jpg", "quicktime" => "mov", "mpeg" => "mp3", end => end }).trim().to_owned();
    if let Some(x) = m.image_message.as_option() { return said("image", own(&x.caption), format!("picture.{}", end(&x.mimetype, "jpg"))); }
    if let Some(x) = m.video_message.as_option() { return said("video", own(&x.caption), format!("video.{}", end(&x.mimetype, "mp4"))); }
    if let Some(x) = m.ptv_message.as_option() { return said("video", own(&x.caption), format!("video.{}", end(&x.mimetype, "mp4"))); }
    if let Some(x) = m.audio_message.as_option() { return said(if x.ptt == Some(true) { "voice" } else { "audio" }, x.seconds.map(|s| format!("{}:{:02}", s / 60, s % 60)).unwrap_or_default(), format!("sound.{}", end(&x.mimetype, "ogg"))); }
    if let Some(x) = m.document_message.as_option() { return said("file", own(&x.caption), x.file_name.clone().or_else(|| x.title.clone()).unwrap_or_else(|| format!("file.{}", end(&x.mimetype, "bin")))); }
    if m.sticker_message.is_set() { return said("sticker", String::new(), "sticker.webp".into()); }
    if let Some(x) = m.location_message.as_option() { return said("location", format!("{} {} https://maps.google.com/?q={},{}", own(&x.name), own(&x.address), x.degrees_latitude.unwrap_or_default(), x.degrees_longitude.unwrap_or_default()).trim().to_owned(), String::new()); }
    if m.live_location_message.is_set() { return said("location", "Live location".into(), String::new()); }
    if let Some(x) = m.contact_message.as_option() {
        let numbers: Vec<_> = own(&x.vcard).lines().filter(|line| line.contains("TEL")).filter_map(|line| line.rsplit(':').next().map(str::trim).map(str::to_owned)).collect();
        return said("contact", format!("{} {}", own(&x.display_name), numbers.join(", ")).trim().to_owned(), String::new());
    }
    if let Some(x) = m.contacts_array_message.as_option() { return said("contact", x.contacts.iter().map(|c| own(&c.display_name)).collect::<Vec<_>>().join(", "), String::new()); }
    for poll in [&m.poll_creation_message, &m.poll_creation_message_v2, &m.poll_creation_message_v3] {
        if let Some(x) = poll.as_option() { return said("poll", format!("{}\n{}", own(&x.name), x.options.iter().map(|o| format!("- {}", own(&o.option_name))).collect::<Vec<_>>().join("\n")), String::new()); }
    }
    if let Some(x) = m.event_message.as_option() { return said("event", format!("{}\n{}", own(&x.name), own(&x.description)).trim().to_owned(), String::new()); }
    if let Some(x) = m.group_invite_message.as_option() { return said("invite", format!("{} {}", own(&x.group_name), own(&x.caption)).trim().to_owned(), String::new()); }
    if let Some(text) = bots::words(m) { return said("text", text, String::new()); }
    // What companies send: a text with buttons or a list below it.
    let shop = m.buttons_message.as_option().and_then(|x| x.content_text.clone())
        .or_else(|| m.list_message.as_option().map(|x| format!("{}\n{}", own(&x.title), own(&x.description)).trim().to_owned()))
        .or_else(|| m.interactive_message.as_option().and_then(|x| x.body.as_option()).and_then(|x| x.text.clone()))
        .or_else(|| m.template_message.as_option().and_then(|x| x.hydrated_template.as_option()).and_then(|x| x.hydrated_content_text.clone()));
    if let Some(text) = shop.filter(|text| !text.is_empty()) { return said("text", text, String::new()); }
    message.text_content().filter(|text| !text.is_empty()).map(|text| Said { kind: "text", text: text.to_owned(), file: String::new(), quote })
}

/// A change to an earlier message. `true` when that is what it was.
fn changed(shared: &Shared, chat: &str, who: &str, message: &wa::Message) -> Outcome<bool> {
    let m = message.get_base_message();
    if let Some(reaction) = m.reaction_message.as_option() {
        if let Some(id) = reaction.key.as_option().and_then(|key| key.id.as_deref()) {
            shared.book.react(chat, id, who, reaction.text.as_deref().unwrap_or_default())?;
        }
        return Ok(true);
    }
    let Some(order) = m.protocol_message.as_option() else { return Ok(false) };
    let Some(id) = order.key.as_option().and_then(|key| key.id.as_deref()) else { return Ok(true) };
    // Only the author can change a message; in groups, admins can delete those of others.
    let author = shared.book.message(chat, id).ok().map(|m| if m.me { shared.book.real(who) == shared.book.real(&m.sender) } else { m.sender == shared.book.real(who) });
    if let Some(edited) = order.edited_message.as_option() {
        // A bot writes its answer by changing it again and again; the first piece may have been missed.
        if bots::is_bot(&shared.book.real(who)) {
            if let Some(said) = read(edited) { shared.book.grow(&Message { chat: chat.into(), id: id.into(), sender: who.into(), at: now(), kind: said.kind.into(), text: said.text, file: said.file, quote: said.quote, raw: encode(edited), ..Default::default() })?; }
            return Ok(true);
        }
        if author == Some(true) {
            shared.book.edit(chat, id, &read(edited).map(|said| said.text).unwrap_or_default())?;
        }
    } else if order.r#type.is_none() || order.r#type == Some(wa::message::protocol_message::Type::REVOKE) {
        if author == Some(true) || is_group(chat) {
            shared.book.revoke(chat, id)?;
        }
    }
    Ok(true)
}

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64
}

/// A message just arrived, also one the user sent from the phone.
fn arrived(shared: &Shared, one: &InboundMessage) -> Outcome<()> {
    let (info, source) = (&one.info, &one.info.source);
    let (chat, sender) = (source.chat.to_non_ad_string(), source.sender.to_non_ad_string());
    for (known, other) in [(Some(&source.sender), source.sender_alt.as_ref()), (Some(&source.chat), source.recipient_alt.as_ref().filter(|_| !source.is_group))] {
        if let (Some(known), Some(other)) = (known, other) {
            let (a, b) = (known.to_non_ad_string(), other.to_non_ad_string());
            shared.book.alias(&a, &b)?;
            shared.book.alias(&b, &a)?;
        }
    }
    if !source.is_from_me {
        shared.book.call(&sender, info.push_name.as_str(), Sure::Own)?;
    }
    if changed(shared, &chat, &sender, &one.message)? {
        shared.tell(json!({ "news": "chat", "chat": shared.book.real(&chat) }));
        return Ok(());
    }
    // Status updates are not part of a chat with someone.
    let bot = bots::is_bot(&sender) && !source.is_from_me;
    // The pieces of one answer come as messages of their own, which name the first.
    let id = info.bot_info.as_ref().filter(|_| bot).and_then(|x| x.edit_target_id.as_ref()).map_or_else(|| info.id.to_string(), ToString::to_string);
    let said = match read(&one.message) {
        Some(said) => said,
        // Better to say that there is something than to be silent.
        None if bot && one.message.protocol_message.as_option().is_none() && shared.book.message(&chat, &id).is_err() => Said { kind: "text", text: UNSEEN.into(), ..Said::default() },
        None => return Ok(()),
    };
    let message = Message { chat: chat.clone(), id, sender, me: source.is_from_me, at: info.timestamp.as_secs(), kind: said.kind.into(), text: said.text, file: said.file, quote: said.quote, raw: encode(&one.message) };
    let new = if bot { shared.book.grow(&message)? } else { shared.book.add(&message)? };
    if !new {
        if bot { shared.tell(json!({ "news": "chat", "chat": shared.book.real(&chat) })); }
        return Ok(());
    }
    if chat == STATUS {
        shared.tell(json!({ "news": "status" }));
        return Ok(());
    }
    if source.is_from_me { shared.book.mark(&chat, "unread", 0)?; } else { shared.book.more_unread(&chat)?; }
    let real = shared.book.real(&chat);
    shared.tell(json!({ "news": "message", "chat": real, "name": shared.book.name(&real), "from": shared.book.name(&message.sender), "group": is_group(&real), "me": message.me, "id": message.id, "at": message.at, "kind": message.kind, "text": message.text }));
    Ok(())
}

fn history(shared: &Shared, lazy: &LazyHistorySync) -> Outcome<()> {
    let Some(all) = lazy.get() else { return Ok(()) };
    shared.book.together(|| {
        for pair in &all.phone_number_to_lid_mappings {
            if let (Some(jid), Some(lid)) = (&pair.pn_jid, &pair.lid_jid) { shared.book.alias(lid, jid)?; }
        }
        for one in &all.pushnames {
            if let (Some(id), Some(name)) = (&one.id, &one.pushname) { shared.book.call(id, name, Sure::Own)?; }
        }
        for talk in &all.conversations {
            let chat = talk.id.as_str();
            if let (Some(lid), true) = (&talk.lid_jid, chat.ends_with("@s.whatsapp.net")) { shared.book.alias(lid, chat)?; }
            if let (Some(jid), true) = (&talk.pn_jid, chat.ends_with("@lid")) { shared.book.alias(chat, jid)?; }
            if let Some(name) = talk.name.as_ref().or(talk.display_name.as_ref()) { shared.book.call(chat, name, if is_group(chat) { Sure::Group } else { Sure::Saved })?; }
            for one in talk.messages.iter().filter_map(|m| m.message.as_option()) {
                let (Some(key), Some(message)) = (one.key.as_option(), one.message.as_option()) else { continue };
                let me = key.from_me == Some(true);
                let sender = if me { "me".to_owned() } else { one.participant.clone().or_else(|| key.participant.clone()).unwrap_or_else(|| chat.to_owned()) };
                if !me { shared.book.call(&sender, one.push_name.as_deref().unwrap_or_default(), Sure::Own)?; }
                if changed(shared, chat, &sender, message)? { continue; }
                let Some(said) = read(message) else { continue };
                shared.book.add(&Message { chat: chat.into(), id: key.id.clone().unwrap_or_default(), sender, me, at: one.message_timestamp.unwrap_or_default() as i64, kind: said.kind.into(), text: said.text, file: said.file, quote: said.quote, raw: encode(message) })?;
                if one.starred == Some(true) { shared.book.star(chat, key.id.as_deref().unwrap_or_default(), true)?; }
            }
            if let Some(at) = talk.conversation_timestamp.or(talk.last_msg_timestamp) { shared.book.mark(chat, "at", at as i64)?; }
            shared.book.mark(chat, "unread", i64::from(talk.unread_count.unwrap_or_default()))?;
            shared.book.mark(chat, "pinned", i64::from(talk.pinned.unwrap_or_default()))?;
            shared.book.mark(chat, "archived", i64::from(talk.archived.unwrap_or_default()))?;
            shared.book.mark(chat, "muted", talk.mute_end_time.unwrap_or_default() as i64)?;
        }
        Ok(())
    })
}

pub(crate) async fn heed(shared: &Arc<Shared>, turn: u64, event: &Event, client: &Arc<Client>) {
    let book = &shared.book;
    let touched = |chat: &Jid| shared.tell(json!({ "news": "chat", "chat": book.real(&chat.to_non_ad_string()) }));
    let failed: Outcome<()> = async {
        match event {
            Event::Connected(_) if client.is_logged_in() => {
                let _ = std::fs::write(shared.folder.join("linked"), "");
                shared.change(turn, |now| { now.state = "on"; now.qr.clear(); now.code.clear(); now.note.clear(); });
                // The names of groups. One request, the same WhatsApp Web makes.
                let (shared, client) = (shared.clone(), client.clone());
                tokio::spawn(async move {
                    for group in client.groups().list_participating().await.unwrap_or_default() {
                        let _ = shared.book.call(&group.id.to_non_ad_string(), group.subject.as_deref().unwrap_or_default(), Sure::Group);
                    }
                    shared.tell(json!({ "news": "chats" }));
                });
            }
            Event::Disconnected(_) => shared.change(turn, |now| if now.state == "on" { now.state = "lost"; }),
            Event::PairingQrCodesExhausted(_) => shared.change(turn, |now| { now.state = "off"; now.qr.clear(); now.note = "The code expired. Connect again for a new one.".into(); }),
            Event::PairingCodeError(e) => shared.change(turn, |now| now.note = format!("WhatsApp gave no code: {}", e.error)),
            Event::PairError(_) => shared.change(turn, |now| { now.state = "off"; now.note = "Linking failed. Try again.".into(); }),
            Event::LoggedOut(_) => {
                let _ = std::fs::remove_file(shared.folder.join("linked"));
                shared.change(turn, |now| { now.state = "off"; now.qr.clear(); now.note = "This computer was unlinked, on the phone or by WhatsApp. Connect again to go on.".into(); });
            }
            Event::StreamReplaced(_) => shared.change(turn, |now| { now.state = "off"; now.note = "WhatsApp was opened with this sign-in somewhere else.".into(); }),
            Event::TemporaryBan(ban) => shared.change(turn, |now| { now.state = "blocked"; now.note = format!("WhatsApp blocked this account for {} hours: {:?}. Do not connect again before that.", ban.expire.as_secs().div_ceil(3600), ban.code); }),
            Event::ClientOutdated(_) => shared.change(turn, |now| { now.state = "off"; now.note = "WhatsApp no longer accepts this version. An update of All in One Code is needed.".into(); }),
            Event::Messages(batch) => for one in batch.iter() { arrived(shared, one)?; },
            Event::UndecryptableMessage(one) if bots::is_bot(&one.info.source.sender.to_non_ad_string()) && !one.info.source.is_from_me => {
                let source = &one.info.source;
                let id = one.info.bot_info.as_ref().and_then(|x| x.edit_target_id.as_ref()).map_or_else(|| one.info.id.to_string(), ToString::to_string);
                book.add(&Message { chat: source.chat.to_non_ad_string(), id, sender: source.sender.to_non_ad_string(), at: one.info.timestamp.as_secs(), kind: "text".into(), text: UNSEEN.into(), ..Default::default() })?;
                touched(&source.chat);
            }
            Event::HistorySync(lazy) => {
                let (shared, lazy) = (shared.clone(), lazy.clone());
                tokio::task::spawn_blocking(move || {
                    if let Err(e) = history(&shared, &lazy) { shared.tell(json!({ "news": "alert", "text": e })); }
                    shared.tell(json!({ "news": "chats", "progress": lazy.progress() }));
                });
            }
            Event::Receipt(receipt) => {
                let state = match receipt.r#type { ReceiptType::Delivered => 2, ReceiptType::Read | ReceiptType::Played => 3, ReceiptType::ReadSelf | ReceiptType::PlayedSelf => 0, _ => return Ok(()) };
                let chat = receipt.source.chat.to_non_ad_string();
                // Read on the phone.
                if state == 0 { book.mark(&chat, "unread", 0)?; }
                for id in &receipt.message_ids { if state > 0 { book.state(&chat, &id.to_string(), state)?; } }
                touched(&receipt.source.chat);
            }
            Event::ChatPresence(now) => {
                let doing = match now.state { ChatActivity::Typing => "typing", ChatActivity::RecordingAudio => "recording", _ => "" };
                shared.tell(json!({ "news": "typing", "chat": book.real(&now.source.chat.to_non_ad_string()), "name": book.name(&now.source.sender.to_non_ad_string()), "doing": doing }));
            }
            Event::ContactUpdate(one) => {
                let jid = one.jid.to_non_ad_string();
                if let Some(lid) = &one.action.lid_jid { book.alias(lid, &jid)?; }
                book.call(&jid, one.action.full_name.as_deref().or(one.action.first_name.as_deref()).unwrap_or_default(), Sure::Saved)?;
            }
            Event::GroupUpdate(one) => {
                let id = one.group_jid.clone();
                touched(&id);
            }
            Event::PinUpdate(one) => { book.mark(&one.jid.to_non_ad_string(), "pinned", i64::from(one.action.pinned == Some(true)))?; touched(&one.jid); }
            Event::MuteUpdate(one) => { book.mark(&one.jid.to_non_ad_string(), "muted", if one.action.muted == Some(true) { one.action.mute_end_timestamp.unwrap_or(-1) } else { 0 })?; touched(&one.jid); }
            Event::ArchiveUpdate(one) => { book.mark(&one.jid.to_non_ad_string(), "archived", i64::from(one.action.archived == Some(true)))?; touched(&one.jid); }
            Event::MarkChatAsReadUpdate(one) => { book.mark(&one.jid.to_non_ad_string(), "unread", if one.action.read == Some(true) { 0 } else { -1 })?; touched(&one.jid); }
            Event::StarUpdate(one) => { book.star(&one.chat_jid.to_non_ad_string(), &one.message_id, one.action.starred == Some(true))?; touched(&one.chat_jid); }
            Event::DeleteMessageForMeUpdate(one) => { book.forget(&one.chat_jid.to_non_ad_string(), Some(&one.message_id))?; touched(&one.chat_jid); }
            Event::ClearChatUpdate(one) => { book.forget(&one.jid.to_non_ad_string(), None)?; touched(&one.jid); }
            Event::DeleteChatUpdate(one) => { book.drop_chat(&one.jid.to_non_ad_string())?; touched(&one.jid); }
            Event::IncomingCall(call) => crate::calls::heed(shared, client, call).await,
            Event::CallEndedElsewhere(call) => crate::calls::elsewhere(shared, &call.call_id),
            _ => {}
        }
        Ok(())
    }.await;
    if let Err(e) = failed {
        shared.tell(json!({ "news": "alert", "text": e }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_read_and_survive_being_stored() {
        let mut picture = wa::Message::default();
        picture.image_message = protobuf::MessageField::some({
            let mut x = wa::message::ImageMessage::default();
            x.caption = Some("look".into());
            x.mimetype = Some("image/jpeg".into());
            let mut c = wa::ContextInfo::default();
            c.stanza_id = Some("q1".into());
            x.context_info = protobuf::MessageField::some(c);
            x
        });
        let said = read(&decode(&encode(&picture)).unwrap()).unwrap();
        assert_eq!((said.kind, said.text.as_str(), said.file.as_str(), said.quote.as_str()), ("image", "look", "picture.jpg", "q1"));
        assert_eq!(read(&wa::Message::text("hi")).unwrap().text, "hi");
        assert!(read(&wa::Message::default()).is_none());
    }
}
