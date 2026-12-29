//! Everything the app and the agents can do on WhatsApp, by name.

use crate::WhatsApp;
use whatsapp_rust::download::DownloadParams;
use crate::book::{Message, Outcome, STATUS};
use crate::talk::{context, decode, encode, read};
use serde_json::{Value, json};
use std::fmt::{Debug, Display};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use whatsapp_rust::download::{DownloadLimits, Downloadable, MediaType};
use whatsapp_rust::media::{self, AudioOptions, DocumentOptions, ImageOptions, VideoOptions};
use whatsapp_rust::prelude::*;
use whatsapp_rust::protobuf::MessageField;
use whatsapp_rust::wacore_binary::JidExt;
use whatsapp_rust::wacore::iq::privacy::{PrivacyCategory, PrivacyValue};
use whatsapp_rust::wacore::proto_helpers::{MessageExt, build_quote_context_with_info};
use whatsapp_rust::{
    BusinessProfileUpdate, CatalogOptions, ChatTheme, ClearChatOptions, CollectionOptions, CreateCommunityOptions, EditRequest, EventCreationParams, EventRef, EventResponseType, GroupCreateOptions, GroupDescription, GroupParticipantOptions,
    GroupSubject, MediaDeletion, MemberAddMode, MemberLinkMode, MemberShareHistoryMode, MembershipApprovalMode, MessageId, MessageRef, MessageSecret, PinDuration, PollRef, PreviousDescription, ProfilePictureLookup,
    ProfilePictureRequest, ProfilePictureTarget, ProfilePictureType, SendResult, StarredMessages, StatusPrivacySetting, StatusSendOptions, TextStatusExpiry, UploadOptions,
};

/// Name and what it takes. `?` marks what can be left out. A chat is an address, a number with country code, or a name.
pub const DEEDS: &[(&str, &str)] = &[
    ("send", "to, text?, file? (path), reply_to? (message id), mention? [people], as? voice|gif|document, seconds? (length of a voice message)"),
    ("sticker", "to, and either chat, id of a message with the sticker, or file (path of a .webp picture); reply_to?"),
    ("forward", "chat, id, to"), ("react", "chat, id, emoji (empty removes it)"), ("edit", "chat, id, text"), ("delete", "chat, id, everyone? (default true), media?"),
    ("star", "chat, id, on?"), ("pin_message", "chat, id, on?, days? 1|7|30"), ("keep_message", "chat, id, on?"), ("comment", "chat, id, text"), ("file", "chat, id: saves the file of a message and gives its path"),
    ("poll", "to, question, options [..], choices? (how many may be picked)"), ("quiz", "to, question, options [..], correct (0 is the first)"), ("vote", "chat, id, options [names]"),
    ("event", "to, name, start (unix seconds), end?, about?, link?"), ("answer_event", "chat, id, answer going|not_going|maybe, guests?"),
    ("location", "to, latitude, longitude, name?, address?"), ("contact", "to, name, number"), ("schedule", "to, text, at (unix seconds)"),
    ("read", "chat: marks it read and shows blue ticks"), ("unread", "chat"), ("typing", "chat, doing? typing|recording|stop"), ("archive", "chat, on?"), ("pin", "chat, on?"), ("mute", "chat, on?, hours?"), ("lock", "chat, on?"),
    ("clear_chat", "chat, starred?, media?"), ("delete_chat", "chat, media?"), ("disappearing", "chat, seconds (0 turns it off)"), ("theme", "chat, color? (empty clears it)"), ("older", "chat, count?: asks the phone for older messages, which arrive a little later"),
    ("save_contact", "who, name"), ("remove_contact", "who"), ("check_numbers", "numbers [..]"), ("person", "who: about, picture and business"), ("find_username", "username"), ("picture", "who: address of the profile picture"), ("block", "who, on?"), ("blocked", ""), ("watch_presence", "who, on?"),
    ("groups", ""), ("group", "chat: members and settings"), ("create_group", "name, people [..]"), ("group_name", "chat, name"), ("group_about", "chat, text"), ("group_picture", "chat, file? (JPEG; none removes it)"), ("leave_group", "chat"),
    ("add_people", "chat, people [..]"), ("remove_people", "chat, people [..]"), ("make_admin", "chat, people [..], on?"), ("invite_link", "chat, reset?"), ("invite_info", "code"), ("join_group", "code"),
    ("group_settings", "chat, only_admins_send?, only_admins_edit?, approve_new?, members_add?, members_invite?, share_history?, limit_sharing?, admin_reports?"), ("join_requests", "chat"), ("answer_requests", "chat, people [..], accept"), ("member_label", "chat, text"),
    ("communities", ""), ("community", "chat: its groups"), ("create_community", "name, about?"), ("community_group", "chat, name, people? [..]"), ("link_groups", "chat, groups [..], on?"), ("join_subgroup", "chat, group"), ("end_community", "chat"),
    ("channels", ""), ("channel", "chat or invite code"), ("create_channel", "name, about?"), ("follow_channel", "chat, on?"), ("channel_edit", "chat, name?, about?, file? (JPEG)"), ("channel_messages", "chat, count?"), ("channel_react", "chat, server_id, emoji"), ("channel_poll", "chat, question, options [..]"), ("channel_followers", "chat, count?"), ("channel_mute", "chat, on?"), ("delete_channel", "chat"),
    ("status_text", "text, people [..]"), ("status_picture", "file (JPEG), text?, people [..]"), ("status_delete", "id, people [..]"), ("status_seen", "id: tells them that the user saw it"), ("status_people", "who may see the user's status"),
    ("labels", ""), ("create_label", "id, name, color?"), ("delete_label", "id"), ("label_chat", "id, chat, on?"), ("label_message", "id, chat, message, on?"), ("quick_reply", "id, shortcut, text"), ("delete_quick_reply", "id"),
    ("me", ""), ("my_name", "name"), ("my_about", "text"), ("my_status", "text?, emoji?, hours?"), ("my_picture", "file? (JPEG; none removes it)"), ("online", "on?"), ("privacy", ""), ("set_privacy", "what last|online|profile|status|groupadd|readreceipts|calladd, value all|contacts|none|contact_blacklist|match_last_seen|known"),
    ("default_disappearing", "seconds"), ("link_previews", "on?"), ("keep_archived", "on?"), ("business", "who"), ("catalog", "who, count?"), ("collections", "who"), ("order", "who, order, token"), ("my_business", "about?, address?, email?, websites? [..]"),
    ("agents", "business agents and chats"), ("assign_chat", "chat, agent? (none removes it)"), ("limits", "whether WhatsApp limits new chats of this account"), ("security_code", "who"),
];

struct Args<'a>(&'a Value, &'a WhatsApp);

fn no(e: impl Display) -> String {
    format!("WhatsApp: {e}")
}
/// Most answers of the library are plain records.
fn seen(x: impl Debug) -> Value {
    let text = format!("{x:?}");
    let mut end = text.len().min(12_000);
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    json!({ "answer": &text[..end] })
}
fn done() -> Value {
    json!({ "done": true })
}

impl Args<'_> {
    fn maybe(&self, key: &str) -> Option<&str> {
        self.0[key].as_str().map(str::trim).filter(|text| !text.is_empty())
    }
    fn text(&self, key: &str) -> Outcome<&str> {
        self.maybe(key).ok_or_else(|| format!("“{key}” is missing."))
    }
    /// Switches are on unless told otherwise.
    fn on(&self) -> bool {
        self.0["on"] != false
    }
    fn yes(&self, key: &str) -> bool {
        self.0[key] == true
    }
    fn number(&self, key: &str) -> Option<i64> {
        self.0[key].as_i64().or_else(|| self.0[key].as_f64().map(|x| x as i64)).or_else(|| self.0[key].as_str()?.parse().ok())
    }
    fn need(&self, key: &str) -> Outcome<i64> {
        self.number(key).ok_or_else(|| format!("“{key}” is missing."))
    }
    fn list(&self, key: &str) -> Vec<String> {
        match &self.0[key] {
            Value::Array(all) => all.iter().filter_map(Value::as_str).map(str::to_owned).collect(),
            Value::String(one) if !one.trim().is_empty() => vec![one.clone()],
            _ => Vec::new(),
        }
    }
    fn who(&self, key: &str) -> Outcome<Jid> {
        jid(&self.1.book().find(self.text(key)?)?)
    }
    fn people(&self, key: &str) -> Outcome<Vec<Jid>> {
        let all = self.list(key).iter().map(|who| jid(&self.1.book().find(who)?)).collect::<Outcome<Vec<_>>>()?;
        if all.is_empty() { Err(format!("“{key}” is missing.")) } else { Ok(all) }
    }
    fn data(&self, key: &str) -> Outcome<Vec<u8>> {
        load(Path::new(self.text(key)?))
    }
    /// The message named by `chat` and `id`.
    fn message(&self) -> Outcome<Target> {
        let chat = self.who("chat")?;
        let kept = self.1.book().message(&chat.to_string(), self.text("id")?)?;
        let sender = if kept.me { None } else { Some(jid(&kept.sender)?) };
        Ok(Target { chat, sender, kept })
    }
}

fn jid(text: &str) -> Outcome<Jid> {
    text.parse::<Jid>().map_err(|_| format!("“{text}” is not an address on WhatsApp."))
}
fn load(path: &Path) -> Outcome<Vec<u8>> {
    let size = path.metadata().map_err(|e| format!("The file could not be read: {e}"))?.len();
    if size > 100 * 1024 * 1024 {
        return Err("This file is larger than 100 MB.".into());
    }
    std::fs::read(path).map_err(|e| format!("The file could not be read: {e}"))
}

struct Target {
    chat: Jid,
    sender: Option<Jid>,
    kept: Message,
}
impl Target {
    fn at(&self) -> Outcome<MessageRef<'_>> {
        MessageRef::new(&self.chat, MessageId::new(&self.kept.id).map_err(no)?, self.sender.as_ref(), self.kept.me).map_err(no)
    }
    fn secret(&self) -> Outcome<MessageSecret> {
        let message = decode(&self.kept.raw)?;
        let secret = message.message_context_info.as_option().and_then(|c| c.message_secret.clone()).ok_or("The key of this poll or event is not known here.")?;
        MessageSecret::try_from(secret).map_err(no)
    }
}

fn mime(path: &Path) -> &'static str {
    match path.extension().unwrap_or_default().to_string_lossy().to_lowercase().as_str() {
        "jpg" | "jpeg" => "image/jpeg", "png" => "image/png", "webp" => "image/webp", "gif" => "image/gif", "mp4" | "m4v" => "video/mp4", "mov" => "video/quicktime", "3gp" => "video/3gpp",
        "mp3" => "audio/mpeg", "ogg" | "opus" => "audio/ogg; codecs=opus", "m4a" | "aac" => "audio/mp4", "wav" => "audio/wav", "pdf" => "application/pdf", "txt" | "md" => "text/plain", "csv" => "text/csv", "json" => "application/json", "zip" => "application/zip",
        "doc" => "application/msword", "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "xls" => "application/vnd.ms-excel", "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint", "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation", _ => "application/octet-stream",
    }
}

/// A name that can only be a file in its folder.
pub fn safe(name: &str) -> String {
    let name: String = name.chars().map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { '_' } else { c }).collect();
    let name = name.trim_matches(['.', ' ']).chars().rev().take(120).collect::<Vec<_>>().into_iter().rev().collect::<String>();
    if name.is_empty() { "file".into() } else { name }
}

/// Keeps what was just sent, because WhatsApp does not send it back to this device.
fn keep(app: &WhatsApp, sent: &SendResult) -> Outcome<Value> {
    let chat = app.book().real(&sent.to.to_non_ad_string());
    let id = sent.message_id.to_string();
    if let Some(said) = read(&sent.message) {
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
        app.book().add(&Message { chat: chat.clone(), id: id.clone(), sender: "me".into(), me: true, at: now, kind: said.kind.into(), text: said.text, file: said.file, quote: said.quote, raw: encode(&sent.message) })?;
        app.book().state(&chat, &id, 1)?;
        app.book().mark(&chat, "unread", 0)?;
    }
    app.shared.tell(json!({ "news": "chat", "chat": chat }));
    Ok(json!({ "sent": true, "to": app.book().name(&chat), "chat": chat, "id": id }))
}

async fn send(app: &WhatsApp, client: &Arc<Client>, args: &Args<'_>) -> Outcome<Value> {
    let to = args.who("to")?;
    let mentioned = args.list("mention").iter().map(|who| app.book().find(who)).collect::<Outcome<Vec<_>>>()?;
    let mut about = None;
    if let Some(id) = args.maybe("reply_to") {
        let quoted = app.book().message(&to.to_string(), id)?;
        let sender = if quoted.me { client.pn().ok_or("WhatsApp is not connected.")?.to_non_ad() } else { jid(&quoted.sender)? };
        about = Some(build_quote_context_with_info(id, &sender, &to, &to, &decode(&quoted.raw)?));
    }
    // An answer to a status goes to its author, and names the status it is about.
    if let Some(id) = args.maybe("status") {
        let quoted = app.book().message(STATUS, id)?;
        about = Some(build_quote_context_with_info(id, &jid(&quoted.sender)?, &jid(STATUS)?, &to, &decode(&quoted.raw)?));
    }
    if !mentioned.is_empty() {
        about.get_or_insert_default().mentioned_jid = mentioned;
    }
    let text = args.maybe("text");
    let Some(file) = args.maybe("file") else {
        let text = text.ok_or("Give a text or a file.")?;
        let message = match about { Some(about) => wa::Message::text_with_context(text, about), None => wa::Message::text(text) };
        return keep(app, &client.send_message(to, message).await.map_err(no)?);
    };
    let path = PathBuf::from(file);
    let data = load(&path)?;
    let (kind, wish) = (mime(&path), args.maybe("as").unwrap_or_default());
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let as_file = wish == "document" || !(kind.starts_with("video/mp4") || kind.starts_with("audio/") || matches!(kind, "image/jpeg" | "image/png" | "image/webp"));
    let media = if as_file { MediaType::Document } else if kind.starts_with("image/") { MediaType::Image } else if kind.starts_with("video/") { MediaType::Video } else { MediaType::Audio };
    let up = client.upload(data, media, UploadOptions::default()).await.map_err(no)?;
    let about = about.map(Box::new);
    macro_rules! with { ($options:expr) => {{ let mut o = $options.with_mimetype(kind); if let Some(about) = about { o = o.with_context_info(about); } o }} }
    let message = match media {
        MediaType::Image => { let mut o = with!(ImageOptions::default()); if let Some(text) = text { o = o.with_caption(text); } media::image_message(up, o) }
        MediaType::Video => { let mut o = with!(VideoOptions::default()).with_gif_playback(wish == "gif"); if let Some(text) = text { o = o.with_caption(text); } media::video_message(up, o) }
        MediaType::Audio => {
            let mut o = with!(AudioOptions::default()).with_ptt(wish == "voice");
            o.duration_seconds = args.number("seconds").and_then(|n| u32::try_from(n).ok());
            o.waveform = args.0["waveform"].as_array().map(|bars| bars.iter().take(64).map(|x| x.as_u64().unwrap_or_default().min(100) as u8).collect());
            media::audio_message(up, o)
        }
        _ => { let mut o = with!(DocumentOptions::default()).with_file_name(name); if let Some(text) = text { o = o.with_caption(text); } media::document_message(up, o) }
    };
    let sent = keep(app, &client.send_message(to.clone(), message).await.map_err(no)?)?;
    // Its own copy, so that it can be played here without loading it again.
    if wish == "voice" && let Some(id) = sent["id"].as_str() && let Ok(kept) = app.book().message(sent["chat"].as_str().unwrap_or_default(), id) {
        let _ = std::fs::copy(&path, app.shared.folder.join("files").join(format!("{} {}", safe(id), safe(&kept.file))));
    }
    // A sound cannot carry words.
    if let (MediaType::Audio, Some(text)) = (media, text) {
        keep(app, &client.send_text(to, text).await.map_err(no)?)?;
    }
    Ok(sent)
}

pub fn sticker_in(message: &wa::Message) -> Option<&wa::message::StickerMessage> {
    message.get_base_message().sticker_message.as_option()
}

/// The size, length and kind of the file in a message, and its small picture.
pub fn glance(message: &wa::Message) -> (Value, Option<Vec<u8>>) {
    let m = message.get_base_message();
    if let Some(x) = m.video_message.as_option().or_else(|| m.ptv_message.as_option()) {
        return (json!({ "mime": x.mimetype, "size": x.file_length, "seconds": x.seconds, "loops": x.gif_playback == Some(true) }), x.jpeg_thumbnail.clone());
    }
    if let Some(x) = m.document_message.as_option() {
        return (json!({ "mime": x.mimetype, "size": x.file_length, "pages": x.page_count.filter(|n| *n > 0) }), x.jpeg_thumbnail.clone());
    }
    if let Some(x) = m.extended_text_message.as_option() {
        return (json!({ "back": x.background_argb }), None);
    }
    match m.image_message.as_option() {
        Some(x) => (json!({ "mime": x.mimetype, "size": x.file_length }), x.jpeg_thumbnail.clone()),
        None => (json!({}), None),
    }
}

/// Sends a sticker anew instead of forwarding it. It is uploaded again, because WhatsApp drops old files.
async fn sticker(app: &WhatsApp, client: &Arc<Client>, args: &Args<'_>) -> Outcome<Value> {
    let to = args.who("to")?;
    let (path, mut proto) = match args.maybe("file") {
        Some(file) => {
            let mut proto = wa::message::StickerMessage::default();
            (proto.width, proto.height) = (Some(512), Some(512));
            (PathBuf::from(file), proto)
        }
        None => {
            let proto = sticker_in(&decode(&args.message()?.kept.raw)?).cloned().ok_or("That message has no sticker.")?;
            (PathBuf::from(file(app, client, args).await?["path"].as_str().unwrap_or_default()), proto)
        }
    };
    if mime(&path) != "image/webp" {
        return Err("A sticker has to be a .webp picture.".into());
    }
    let up = client.upload(load(&path)?, MediaType::Sticker, UploadOptions::default()).await.map_err(no)?;
    proto.mimetype.get_or_insert_with(|| "image/webp".to_owned());
    proto.url = Some(up.url);
    proto.direct_path = Some(up.direct_path);
    proto.media_key = Some(up.media_key.to_vec());
    proto.file_sha256 = Some(up.file_sha256.to_vec());
    proto.file_enc_sha256 = Some(up.file_enc_sha256.to_vec());
    proto.file_length = Some(up.file_length);
    proto.media_key_timestamp = Some(up.media_key_timestamp);
    // What the other message answered or was forwarded from is nobody's business here.
    proto.context_info = MessageField::none();
    if let Some(id) = args.maybe("reply_to") {
        let quoted = app.book().message(&to.to_string(), id)?;
        let sender = if quoted.me { client.pn().ok_or("WhatsApp is not connected.")?.to_non_ad() } else { jid(&quoted.sender)? };
        proto.context_info = MessageField::some(build_quote_context_with_info(id, &sender, &to, &to, &decode(&quoted.raw)?));
    }
    let mut message = wa::Message::default();
    message.sticker_message = MessageField::some(proto);
    keep(app, &client.send_message(to, message).await.map_err(no)?)
}

/// Gives a file its name only once all of it is there, because someone else may be waiting to read it.
fn put(folder: &Path, path: &Path, data: &[u8]) -> std::io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    std::fs::create_dir_all(folder)?;
    let part = folder.join(format!("part-{}-{}", std::process::id(), NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)));
    let done = std::fs::write(&part, data).and_then(|()| std::fs::rename(&part, path));
    if done.is_err() {
        let _ = std::fs::remove_file(&part);
        // Another request may have finished it, and somebody reads it now.
        if std::fs::metadata(path).is_ok_and(|there| there.len() == data.len() as u64) { return Ok(()); }
    }
    done
}

#[test]
fn a_file_appears_only_when_it_is_whole() {
    let room = tempfile::tempdir().unwrap();
    let (folder, path, data) = (room.path().join("files"), room.path().join("files").join("a.jpg"), vec![7u8; 3 << 20]);
    put(&folder, &path, &data).unwrap();
    std::thread::scope(|s| {
        for _ in 0..4 { s.spawn(|| for _ in 0..8 { put(&folder, &path, &data).unwrap(); }); }
        for _ in 0..200 { if let Ok(seen) = std::fs::read(&path) { assert_eq!(seen.len(), data.len()); } }
    });
    assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 1);
}

/// Files in channels are not encrypted. Voice messages there come with a key all the same, but without the sum of an encrypted file.
fn unlocked(file: &dyn Downloadable) -> Option<DownloadParams> {
    if file.media_key().is_none() || file.file_enc_sha256().is_some_and(|sum| !sum.is_empty()) {
        return None;
    }
    DownloadParams::plaintext(file.direct_path()?, file.file_sha256()?, file.file_length().unwrap_or_default(), file.app_info()).ok()
}

#[test]
fn a_voice_message_of_a_channel_is_not_decrypted() {
    let mut x = wa::message::AudioMessage::default();
    (x.direct_path, x.file_sha256, x.media_key, x.file_length) = (Some("/m1/v/x".into()), Some(vec![5; 32]), Some(vec![1; 32]), Some(9));
    assert!(unlocked(&x).is_some_and(|open| open.media_key().is_none() && open.file_sha256() == Some(&[5; 32])));
    x.file_enc_sha256 = Some(vec![3; 32]);
    assert!(unlocked(&x).is_none());
}

async fn file(app: &WhatsApp, client: &Arc<Client>, args: &Args<'_>) -> Outcome<Value> {
    let target = args.message()?;
    let folder = app.shared.folder.join("files");
    let path = folder.join(format!("{} {}", safe(&target.kept.id), safe(&target.kept.file)));
    let message = decode(&target.kept.raw).ok();
    let about = message.as_ref().map(|m| glance(m).0["size"].as_u64());
    // Half a file, for example from a program that was ended while it wrote, is loaded again.
    let whole = std::fs::metadata(&path).is_ok_and(|there| there.len() > 0 && about.flatten().is_none_or(|size| there.len() >= size));
    if !whole {
        let message = decode(&target.kept.raw)?;
        let m = message.get_base_message();
        let limits = DownloadLimits::new(210 * 1024 * 1024, 200 * 1024 * 1024);
        macro_rules! first { ($($field:ident),*) => {{ let mut found: Option<&dyn Downloadable> = None; $( if let Some(x) = m.$field.as_option() { found = Some(x); } )* found }} }
        let file = first!(image_message, video_message, ptv_message, audio_message, document_message, sticker_message).ok_or("This message has no file.")?;
        let open = unlocked(file);
        let file = open.as_ref().map_or(file, |x| x as &dyn Downloadable);
        let data = client.download(file, limits).await.map_err(|e| {
            let why = format!("{e}");
            if ["403", "404", "410"].iter().any(|code| why.contains(&format!("http_status: Some({code})"))) { "WhatsApp no longer has this file. It keeps files for a few weeks only.".into() } else { format!("The file could not be loaded: {why}") }
        })?;
        put(&folder, &path, &data).map_err(|e| format!("The file could not be saved: {e}"))?;
    }
    Ok(json!({ "path": path, "kind": target.kept.kind, "name": target.kept.file }))
}

/// What the phone last said about who may see the user's status, for the message itself.
fn audience(client: &Client) -> StatusSendOptions {
    use wa::sync_action_value::status_privacy_action::StatusDistributionMode as Mode;
    StatusSendOptions::default().with_privacy(match client.status().audience().and_then(|x| x.mode.as_ref().and_then(|m| m.as_known())) {
        None | Some(Mode::CONTACTS) => StatusPrivacySetting::Contacts,
        Some(Mode::DENY_LIST) => StatusPrivacySetting::DenyList,
        Some(_) => StatusPrivacySetting::AllowList,
    })
}

/// The people a new status goes to, by the user's own privacy setting. `sure` is false when the phone has not told that setting.
fn status_people(app: &WhatsApp, client: &Client) -> Outcome<Value> {
    use wa::sync_action_value::status_privacy_action::StatusDistributionMode as Mode;
    let known = client.status().audience();
    let mode = known.as_ref().and_then(|x| x.mode.as_ref().and_then(|m| m.as_known()));
    let named: Vec<String> = known.iter().flat_map(|x| x.user_jid.iter()).map(|who| app.book().real(who)).collect();
    let people: Vec<(String, String)> = match mode {
        None | Some(Mode::CONTACTS) => app.book().saved()?,
        Some(Mode::DENY_LIST) => app.book().saved()?.into_iter().filter(|(who, _)| !named.contains(who)).collect(),
        Some(_) => named.into_iter().map(|who| { let name = app.book().name(&who); (who, name) }).collect(),
    };
    Ok(json!({ "sure": mode.is_some(), "people": people.iter().map(|(who, name)| json!({ "who": who, "name": name })).collect::<Vec<_>>() }))
}

async fn read_chat(app: &WhatsApp, client: &Arc<Client>, chat: &Jid) -> Outcome<Value> {
    let name = chat.to_non_ad_string();
    let mut by: Vec<(String, Vec<String>)> = Vec::new();
    for (sender, id) in app.book().waiting(&name)? {
        match by.iter_mut().find(|(known, _)| *known == sender) { Some((_, ids)) => ids.push(id), None => by.push((sender, vec![id])) }
    }
    for (sender, ids) in by {
        let (sender, ids): (_, Vec<_>) = (jid(&sender)?, ids.iter().map(String::as_str).collect());
        client.mark_as_read(chat, chat.is_group().then_some(&sender), &ids).await.map_err(no)?;
    }
    app.book().mark(&name, "unread", 0)?;
    app.shared.tell(json!({ "news": "chat", "chat": app.book().real(&name) }));
    Ok(done())
}

pub async fn act(app: &WhatsApp, name: &str, raw: &Value) -> Outcome<Value> {
    if !DEEDS.iter().any(|(known, _)| *known == name) {
        return Err(format!("There is no action called “{name}”."));
    }
    let args = &Args(raw, app);
    // What is already here does not need a connection.
    if name == "file" {
        let target = args.message()?;
        let path = app.shared.folder.join("files").join(format!("{} {}", safe(&target.kept.id), safe(&target.kept.file)));
        if path.exists() {
            return Ok(json!({ "path": path, "kind": target.kept.kind, "name": target.kept.file }));
        }
    }
    let client = &app.client().await?;
    let (book, on) = (app.book(), args.on());
    let local = |chat: &Jid, field: &str, value: i64| { let _ = book.mark(&chat.to_non_ad_string(), field, value); app.shared.tell(json!({ "news": "chat", "chat": book.real(&chat.to_non_ad_string()) })); };
    let subject = |text: &str| GroupSubject::new(text).map_err(no);
    Ok(match name {
        "send" => send(app, client, args).await?,
        "sticker" => sticker(app, client, args).await?,
        "forward" => { let target = args.message()?; let to = args.who("to")?; keep(app, &client.forward_message(to, &decode(&target.kept.raw)?).await.map_err(no)?)? }
        "react" => {
            let (target, emoji) = (args.message()?, raw["emoji"].as_str().unwrap_or_default());
            client.send_reaction(&target.at()?, emoji).await.map_err(no)?;
            book.react(&target.kept.chat, &target.kept.id, "me", emoji)?;
            app.shared.tell(json!({ "news": "chat", "chat": target.kept.chat }));
            done()
        }
        "edit" => {
            let (target, text) = (args.message()?, args.text("text")?);
            if !target.kept.me { return Err("Only your own messages can be changed.".into()); }
            let old = decode(&target.kept.raw)?;
            let new = match context(&old) { Some(about) => wa::Message::text_with_context(text, about.clone()), None => wa::Message::text(text) };
            client.edit_message(EditRequest::new(target.at()?, new)).await.map_err(no)?;
            book.edit(&target.kept.chat, &target.kept.id, text)?;
            app.shared.tell(json!({ "news": "chat", "chat": target.kept.chat }));
            done()
        }
        "delete" => {
            let target = args.message()?;
            if raw["everyone"] != false {
                client.revoke_message(&target.at()?).await.map_err(no)?;
                book.revoke(&target.kept.chat, &target.kept.id)?;
            } else {
                client.chat_actions().delete_message_for_me(&target.at()?, args.yes("media"), Some(target.kept.at)).await.map_err(no)?;
                book.forget(&target.kept.chat, Some(&target.kept.id))?;
            }
            app.shared.tell(json!({ "news": "chat", "chat": target.kept.chat }));
            done()
        }
        "star" => {
            let target = args.message()?;
            if on { client.chat_actions().star_message(&target.at()?).await } else { client.chat_actions().unstar_message(&target.at()?).await }.map_err(no)?;
            book.star(&target.kept.chat, &target.kept.id, on)?;
            app.shared.tell(json!({ "news": "chat", "chat": target.kept.chat }));
            done()
        }
        "pin_message" => {
            let target = args.message()?;
            let days = match args.number("days") { Some(1) => PinDuration::Hours24, Some(30) => PinDuration::Days30, _ => PinDuration::Days7 };
            if on { client.pin_message(&target.at()?, days).await } else { client.unpin_message(&target.at()?).await }.map_err(no)?;
            done()
        }
        "keep_message" => { let target = args.message()?; client.keep_message(&target.at()?, on).await.map_err(no)?; done() }
        "comment" => { let target = args.message()?; keep(app, &client.comments().send_text(&target.at()?, args.text("text")?).await.map_err(no)?)? }
        "file" => file(app, client, args).await?,
        "poll" => { let made = client.polls().create(args.who("to")?, args.text("question")?, &args.list("options"), args.number("choices").unwrap_or(1).max(0) as u32).await.map_err(no)?; keep(app, made.send_result())? }
        "quiz" => { let made = client.polls().create_quiz(args.who("to")?, args.text("question")?, &args.list("options"), args.need("correct")?.max(0) as usize).await.map_err(no)?; keep(app, made.send_result())? }
        "vote" => {
            let target = args.message()?;
            let (me, secret) = (client.pn().ok_or("WhatsApp is not connected.")?.to_non_ad(), target.secret()?);
            client.polls().vote(&PollRef::new(target.at()?, target.sender.as_ref().unwrap_or(&me), &secret).map_err(no)?, &args.list("options")).await.map_err(no)?;
            done()
        }
        "event" => {
            let params = EventCreationParams::builder().name(args.text("name")?.to_owned()).start_time(args.need("start")?).maybe_end_time(args.number("end")).maybe_description(args.maybe("about").map(str::to_owned)).maybe_join_link(args.maybe("link").map(str::to_owned)).build();
            let made = client.events().create(args.who("to")?, params).await.map_err(no)?;
            keep(app, made.send_result())?
        }
        "answer_event" => {
            let target = args.message()?;
            let (me, secret) = (client.pn().ok_or("WhatsApp is not connected.")?.to_non_ad(), target.secret()?);
            let answer = match args.text("answer")? { "going" => EventResponseType::GOING, "not_going" => EventResponseType::NOT_GOING, "maybe" => EventResponseType::MAYBE, _ => return Err("“answer” is going, not_going or maybe.".into()) };
            client.events().respond(&EventRef::new(target.at()?, target.sender.as_ref().unwrap_or(&me), &secret).map_err(no)?, answer, args.number("guests").map(|n| n as i32)).await.map_err(no)?;
            done()
        }
        "location" => {
            let mut place = wa::message::LocationMessage::default();
            place.degrees_latitude = Some(raw["latitude"].as_f64().ok_or("“latitude” is missing.")?);
            place.degrees_longitude = Some(raw["longitude"].as_f64().ok_or("“longitude” is missing.")?);
            place.name = args.maybe("name").map(str::to_owned);
            place.address = args.maybe("address").map(str::to_owned);
            let mut message = wa::Message::default();
            message.location_message = MessageField::some(place);
            keep(app, &client.send_message(args.who("to")?, message).await.map_err(no)?)?
        }
        "contact" => {
            let clean = |text: &str| text.replace(['\r', '\n', ';'], " ");
            let (person, number) = (clean(args.text("name")?), clean(args.text("number")?));
            let digits: String = number.chars().filter(char::is_ascii_digit).collect();
            let mut card = wa::message::ContactMessage::default();
            card.display_name = Some(person.clone());
            card.vcard = Some(format!("BEGIN:VCARD\nVERSION:3.0\nFN:{person}\nTEL;type=CELL;waid={digits}:+{digits}\nEND:VCARD"));
            let mut message = wa::Message::default();
            message.contact_message = MessageField::some(card);
            keep(app, &client.send_message(args.who("to")?, message).await.map_err(no)?)?
        }
        "schedule" => {
            let at = args.need("at")?.max(0) as u64;
            let mut prepared = client.scheduled().prepare(args.who("to")?, wa::Message::text(args.text("text")?), at).map_err(no)?;
            prepared.publish().await.map_err(no)?;
            json!({ "scheduled": at })
        }
        "read" => read_chat(app, client, &args.who("chat")?).await?,
        "unread" => { let chat = args.who("chat")?; client.chat_actions().mark_chat_as_read(&chat, false, None).await.map_err(no)?; local(&chat, "unread", -1); done() }
        "typing" => {
            let chat = args.who("chat")?;
            match args.maybe("doing") { Some("recording") => client.chatstate().send_recording(&chat).await, Some("stop") => client.chatstate().send_paused(&chat).await, _ => client.chatstate().send_composing(&chat).await }.map_err(no)?;
            done()
        }
        "archive" => { let chat = args.who("chat")?; if on { client.chat_actions().archive_chat(&chat, None).await } else { client.chat_actions().unarchive_chat(&chat, None).await }.map_err(no)?; local(&chat, "archived", i64::from(on)); done() }
        "pin" => { let chat = args.who("chat")?; if on { client.chat_actions().pin_chat(&chat).await } else { client.chat_actions().unpin_chat(&chat).await }.map_err(no)?; local(&chat, "pinned", i64::from(on)); done() }
        "mute" => {
            let chat = args.who("chat")?;
            let until = args.number("hours").map(|hours| std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64 + hours * 3_600_000);
            match (on, until) { (false, _) => client.chat_actions().unmute_chat(&chat).await, (true, Some(until)) => client.chat_actions().mute_chat_until(&chat, until).await, _ => client.chat_actions().mute_chat(&chat).await }.map_err(no)?;
            local(&chat, "muted", if on { until.unwrap_or(-1) } else { 0 });
            done()
        }
        "lock" => { let chat = args.who("chat")?; if on { client.chat_actions().lock_chat(&chat).await } else { client.chat_actions().unlock_chat(&chat).await }.map_err(no)?; done() }
        "clear_chat" => {
            let chat = args.who("chat")?;
            let options = ClearChatOptions::default().with_starred_messages(if args.yes("starred") { StarredMessages::Delete } else { StarredMessages::Keep }).with_media(if args.yes("media") { MediaDeletion::Delete } else { MediaDeletion::Keep });
            client.chat_actions().clear_chat_with_options(&chat, options, None).await.map_err(no)?;
            book.forget(&chat.to_non_ad_string(), None)?;
            local(&chat, "unread", 0);
            done()
        }
        "delete_chat" => { let chat = args.who("chat")?; client.chat_actions().delete_chat(&chat, args.yes("media"), None).await.map_err(no)?; book.drop_chat(&chat.to_non_ad_string())?; app.shared.tell(json!({ "news": "chats" })); done() }
        "disappearing" => {
            let (chat, seconds) = (args.who("chat")?, args.need("seconds")?.max(0) as u32);
            if chat.is_group() { client.groups().set_ephemeral(chat, seconds).await.map_err(no)?; } else { client.set_chat_disappearing_timer(chat, seconds).await.map_err(no)?; }
            done()
        }
        "theme" => { let chat = args.who("chat")?; match args.maybe("color") { Some(color) => client.chat_themes().set(chat, ChatTheme::new(Some(color.to_owned()), None)).await.map_err(no)?, None => client.chat_themes().clear(chat).await.map_err(no)? }; done() }
        "older" => {
            let chat = args.who("chat")?;
            let oldest = book.messages(&chat.to_string(), 100_000, None)?.into_iter().next().ok_or("There is no message yet to start from.")?;
            client.fetch_message_history(&chat, oldest["id"].as_str().unwrap_or_default(), oldest["me"] == true, oldest["at"].as_i64().unwrap_or_default() * 1000, args.number("count").unwrap_or(50).clamp(1, 50) as i32).await.map_err(no)?;
            json!({ "asked": true, "note": "The phone has to be online. The messages arrive within a minute." })
        }
        "save_contact" => { let who = args.who("who")?; let full = args.text("name")?; client.chat_actions().save_contact(&who, Some(full.to_owned()), full.split(' ').next().map(str::to_owned), true).await.map_err(no)?; book.call(&who.to_non_ad_string(), full, crate::book::Sure::Saved)?; done() }
        "remove_contact" => { client.chat_actions().remove_contact(&args.who("who")?).await.map_err(no)?; done() }
        "check_numbers" => {
            let numbers = args.people("numbers")?;
            if numbers.len() > 20 { return Err("Check at most 20 numbers at once. More looks like scraping to WhatsApp and can get the account blocked.".into()); }
            json!(client.contacts().is_on_whatsapp(&numbers).await.map_err(no)?.iter().map(|x| json!({ "chat": x.jid.to_string(), "on_whatsapp": x.is_registered, "business": x.is_business })).collect::<Vec<_>>())
        }
        "person" => {
            let who = args.who("who")?;
            let all = client.contacts().get_user_info(std::slice::from_ref(&who)).await.map_err(no)?;
            json!(all.values().map(|x| json!({ "chat": who.to_string(), "name": book.name(&who.to_string()), "about": x.status, "business": x.is_business })).collect::<Vec<_>>())
        }
        "find_username" => seen(client.contacts().find_by_username(args.text("username")?.trim_start_matches('@'), None).await.map_err(no)?),
        "picture" => {
            let who = args.who("who")?;
            let preview = args.yes("preview");
            if who.to_non_ad_string().ends_with("@newsletter") {
                let info = client.newsletter().get_metadata(&who).await.map_err(no)?;
                let url = if preview { info.preview_url.or(info.picture_url) } else { info.picture_url.or(info.preview_url) };
                return Ok(json!({ "url": url }));
            }
            let size = if preview { ProfilePictureType::Preview } else { ProfilePictureType::Full };
            let request = |target| ProfilePictureRequest::new(target, size).timeout(Some(std::time::Duration::from_secs(8)));
            let target = if who.is_group() { ProfilePictureTarget::Group(&who) } else { ProfilePictureTarget::Contact(&who) };
            let mut result = client.pictures().lookup(request(target)).await.map_err(no)?;
            // Community parents use a different endpoint. Never retry an access denial.
            if preview && who.is_group() && matches!(result, ProfilePictureLookup::NotFound) {
                result = client.pictures().lookup(request(ProfilePictureTarget::Community(&who))).await.map_err(no)?;
            }
            match result {
                ProfilePictureLookup::Found(x) => json!({ "url": if x.url.is_empty() { x.direct_path } else { Some(x.url) } }),
                other => seen(other),
            }
        }
        "block" => { let who = args.who("who")?; if on { client.blocking().block(&who).await } else { client.blocking().unblock(&who).await }.map_err(no)?; done() }
        "blocked" => json!(client.blocking().get_blocklist().await.map_err(no)?.iter().map(|x| book.name(&x.jid.to_non_ad_string())).collect::<Vec<_>>()),
        "watch_presence" => { let who = args.who("who")?; if on { client.presence().subscribe(who).await } else { client.presence().unsubscribe(&who).await }.map_err(no)?; done() }

        "groups" => json!(client.groups().list_participating().await.map_err(no)?.iter().map(|x| json!({ "chat": x.id.to_string(), "name": x.subject, "people": x.participant_count })).collect::<Vec<_>>()),
        "group" => {
            let group = client.groups().fetch_metadata(&args.who("chat")?).await.map_err(no)?;
            let people: Vec<_> = group.participants.iter().map(|x| { let real = x.phone_number.as_ref().unwrap_or(&x.jid).to_non_ad_string(); if let Some(number) = &x.phone_number { let _ = book.alias(&x.jid.to_non_ad_string(), &number.to_non_ad_string()); } json!({ "who": real, "name": book.name(&real), "admin": x.is_admin() }) }).collect();
            json!({ "chat": group.id.to_string(), "name": group.subject, "about": group.description, "people": people })
        }
        "create_group" => {
            let people = args.people("people")?.into_iter().map(|who| GroupParticipantOptions::new(who)).collect();
            let made = client.groups().create_group(GroupCreateOptions::builder().subject(args.text("name")?).participants(people).finish()).await.map_err(no)?;
            seen(made)
        }
        "group_name" => { client.groups().set_subject(args.who("chat")?, subject(args.text("name")?)?).await.map_err(no)?; done() }
        "group_about" => { let text = args.maybe("text").map(GroupDescription::new).transpose().map_err(no)?; client.groups().set_description(args.who("chat")?, text, PreviousDescription::Resolve).await.map_err(no)?; done() }
        "group_picture" => { let chat = args.who("chat")?; if args.maybe("file").is_some() { client.groups().set_profile_picture(chat, args.data("file")?).await } else { client.groups().remove_profile_picture(chat).await }.map_err(no)?; done() }
        "leave_group" => { client.groups().leave(args.who("chat")?).await.map_err(no)?; done() }
        "add_people" => seen(client.groups().add_participants(args.who("chat")?, &args.people("people")?).await.map_err(no)?),
        "remove_people" => seen(client.groups().remove_participants(args.who("chat")?, &args.people("people")?).await.map_err(no)?),
        "make_admin" => { let (chat, people) = (args.who("chat")?, args.people("people")?); seen(if on { client.groups().promote_participants(chat, &people).await } else { client.groups().demote_participants(chat, &people).await }.map_err(no)?) }
        "invite_link" => json!({ "link": client.groups().get_invite_link(args.who("chat")?, args.yes("reset")).await.map_err(no)? }),
        "invite_info" => { let group = client.groups().get_invite_info(code(args.text("code")?)).await.map_err(no)?; json!({ "chat": group.id.to_string(), "name": group.subject, "about": group.description, "people": group.participants.len() }) }
        "join_group" => seen(client.groups().join_with_invite_code(code(args.text("code")?)).await.map_err(no)?),
        "group_settings" => {
            let (chat, groups) = (args.who("chat")?, client.groups());
            let set = |key: &str| raw[key].as_bool();
            if let Some(x) = set("only_admins_send") { groups.set_announce(chat.clone(), x).await.map_err(no)?; }
            if let Some(x) = set("only_admins_edit") { groups.set_locked(chat.clone(), x).await.map_err(no)?; }
            if let Some(x) = set("approve_new") { groups.set_membership_approval(chat.clone(), if x { MembershipApprovalMode::On } else { MembershipApprovalMode::Off }).await.map_err(no)?; }
            if let Some(x) = set("members_add") { groups.set_member_add_mode(chat.clone(), if x { MemberAddMode::AllMemberAdd } else { MemberAddMode::AdminAdd }).await.map_err(no)?; }
            if let Some(x) = set("members_invite") { groups.set_member_link_mode(&chat, if x { MemberLinkMode::AllMemberLink } else { MemberLinkMode::AdminLink }).await.map_err(no)?; }
            if let Some(x) = set("share_history") { groups.set_member_share_history_mode(&chat, if x { MemberShareHistoryMode::AllMemberShare } else { MemberShareHistoryMode::AdminShare }).await.map_err(no)?; }
            if let Some(x) = set("limit_sharing") { groups.set_limit_sharing(&chat, x).await.map_err(no)?; }
            if let Some(x) = set("admin_reports") { groups.set_allow_admin_reports(chat, x).await.map_err(no)?; }
            done()
        }
        "join_requests" => seen(client.groups().get_membership_requests(args.who("chat")?).await.map_err(no)?),
        "answer_requests" => { let (chat, people) = (args.who("chat")?, args.people("people")?); seen(if args.yes("accept") { client.groups().approve_membership_requests(chat, &people).await } else { client.groups().reject_membership_requests(chat, &people).await }.map_err(no)?) }
        "member_label" => { client.groups().update_member_label(args.who("chat")?, args.maybe("text").unwrap_or_default()).await.map_err(no)?; done() }

        "communities" => json!(client.community().list_participating().await.map_err(no)?.iter().map(|x| json!({ "chat": x.id.to_string(), "name": x.subject })).collect::<Vec<_>>()),
        "community" => seen(client.community().get_subgroups(&args.who("chat")?).await.map_err(no)?),
        "create_community" => { let mut options = CreateCommunityOptions::new(args.text("name")?).map_err(no)?; options.description = args.maybe("about").map(GroupDescription::new).transpose().map_err(no)?; seen(client.community().create(options).await.map_err(no)?) }
        "community_group" => { let people = if raw["people"].is_null() { Vec::new() } else { args.people("people")? }; seen(client.community().create_subgroup(args.text("name")?, &people, args.who("chat")?).await.map_err(no)?) }
        "link_groups" => { let (chat, groups) = (args.who("chat")?, args.people("groups")?); if on { seen(client.community().link_subgroups(chat, &groups).await.map_err(no)?) } else { seen(client.community().unlink_subgroups(chat, &groups, false).await.map_err(no)?) } }
        "join_subgroup" => { client.community().join_subgroup(args.who("chat")?, args.who("group")?).await.map_err(no)?; done() }
        "end_community" => { client.community().deactivate(args.who("chat")?).await.map_err(no)?; done() }

        "channels" => seen(client.newsletter().list_subscribed().await.map_err(no)?),
        "channel" => { let which = args.text("chat")?; seen(if which.ends_with("@newsletter") { client.newsletter().get_metadata(&jid(which)?).await } else { client.newsletter().get_metadata_by_invite(code(which)).await }.map_err(no)?) }
        "create_channel" => seen(client.newsletter().create(args.text("name")?, args.maybe("about")).await.map_err(no)?),
        "follow_channel" => { let chat = args.who("chat")?; if on { client.newsletter().join(&chat).await.map_err(no)?; } else { client.newsletter().leave(&chat).await.map_err(no)?; } done() }
        "channel_edit" => { let chat = args.who("chat")?; if raw["name"].is_string() || raw["about"].is_string() { client.newsletter().update(&chat, args.maybe("name"), args.maybe("about")).await.map_err(no)?; } if args.maybe("file").is_some() { client.newsletter().set_picture(&chat, &args.data("file")?).await.map_err(no)?; } done() }
        "channel_messages" => json!(client.newsletter().get_messages(args.who("chat")?, args.number("count").unwrap_or(20).clamp(1, 50) as u32, None).await.map_err(no)?.iter().map(|x| json!({ "server_id": x.server_id, "at": x.timestamp, "text": x.message.as_ref().and_then(|m| read(m)).map(|said| said.text) })).collect::<Vec<_>>()),
        "channel_react" => { client.newsletter().send_reaction_raw(&args.who("chat")?, args.need("server_id")? as u64, raw["emoji"].as_str().unwrap_or_default()).await.map_err(no)?; done() }
        "channel_poll" => { client.newsletter().send_poll(&args.who("chat")?, args.text("question")?, &args.list("options"), 1).await.map_err(no)?; done() }
        "channel_followers" => seen(client.newsletter().get_followers(&args.who("chat")?, args.number("count").unwrap_or(50).clamp(1, 100) as u32).await.map_err(no)?),
        "channel_mute" => { client.newsletter().set_follower_mute(&args.who("chat")?, on).await.map_err(no)?; done() }
        "delete_channel" => { client.newsletter().delete(&args.who("chat")?).await.map_err(no)?; done() }

        "status_text" => { let sent = client.status().send_text(args.text("text")?, 0xFF1E_6E4F, wa::message::extended_text_message::FontType::SYSTEM, &args.people("people")?, audience(client)).await.map_err(no)?; keep(app, &sent)? }
        "status_picture" => {
            let up = client.upload(args.data("file")?, MediaType::Image, UploadOptions::default()).await.map_err(no)?;
            let sent = client.status().send_image(up, Vec::new(), args.maybe("text"), &args.people("people")?, audience(client)).await.map_err(no)?;
            keep(app, &sent)?
        }
        "status_delete" => {
            client.status().revoke(MessageId::new(args.text("id")?).map_err(no)?, &args.people("people")?, StatusSendOptions::default()).await.map_err(no)?;
            app.book().revoke(STATUS, args.text("id")?)?;
            app.shared.tell(json!({ "news": "status" }));
            done()
        }
        "status_seen" => {
            let kept = app.book().message(STATUS, args.text("id")?)?;
            if !kept.me { client.mark_as_read(&jid(STATUS)?, Some(&jid(&kept.sender)?), &[&kept.id]).await.map_err(no)?; }
            done()
        }
        "status_people" => status_people(app, client)?,

        "labels" => seen(client.labels().view_all().await.map_err(no)?),
        "create_label" => { client.labels().create_label(args.text("id")?, args.text("name")?, args.number("color").unwrap_or(0) as i32).await.map_err(no)?; done() }
        "delete_label" => { client.labels().delete_label(args.text("id")?).await.map_err(no)?; done() }
        "label_chat" => { let chat = args.who("chat")?; if on { client.labels().add_chat_label(args.text("id")?, &chat).await } else { client.labels().remove_chat_label(args.text("id")?, &chat).await }.map_err(no)?; done() }
        "label_message" => { let (chat, id) = (args.who("chat")?, MessageId::new(args.text("message")?).map_err(no)?); if on { client.labels().add_message_label(args.text("id")?, &chat, &id).await } else { client.labels().remove_message_label(args.text("id")?, &chat, &id).await }.map_err(no)?; done() }
        "quick_reply" => { client.quick_replies().set_quick_reply(args.text("id")?, args.text("shortcut")?, args.text("text")?, Vec::new(), 0).await.map_err(no)?; done() }
        "delete_quick_reply" => { client.quick_replies().delete_quick_reply(args.text("id")?).await.map_err(no)?; done() }

        "me" => json!({ "address": client.pn().map(|x| x.to_non_ad_string()), "name": client.push_name(), "number": client.pn().map(|x| crate::book::plain(&x.to_non_ad_string())) }),
        "my_name" => { let _ = client.profile().set_push_name(args.text("name")?).await.map_err(no)?; done() }
        "my_about" => { client.profile().set_status_text(args.maybe("text").unwrap_or_default()).await.map_err(no)?; done() }
        "my_status" => {
            match args.maybe("text") { None => client.profile().clear_text_status().await, Some(text) => client.profile().set_text_status(text, args.maybe("emoji"), args.number("hours").map_or(TextStatusExpiry::Never, |h| TextStatusExpiry::After(Duration::from_secs(h.max(1) as u64 * 3600)))).await }.map_err(no)?;
            done()
        }
        "my_picture" => { if args.maybe("file").is_some() { client.profile().set_profile_picture(args.data("file")?).await } else { client.profile().remove_profile_picture().await }.map_err(no)?; done() }
        "online" => { if on { client.presence().set_available().await } else { client.presence().set_unavailable().await }.map_err(no)?; done() }
        "privacy" => seen(client.fetch_privacy_settings().await.map_err(no)?),
        "set_privacy" => {
            let what = PrivacyCategory::try_from(args.text("what")?).map_err(|_| "This privacy setting is not known.".to_owned())?;
            client.set_privacy_setting(what, PrivacyValue::from(args.text("value")?)).await.map_err(no)?;
            done()
        }
        "default_disappearing" => { client.set_default_disappearing_mode(args.need("seconds")?.max(0) as u32).await.map_err(no)?; done() }
        "link_previews" => { client.app_state_settings().set_link_previews_disabled(!on).await.map_err(no)?; done() }
        "keep_archived" => { client.app_state_settings().set_keep_chats_archived(on).await.map_err(no)?; done() }

        "business" => seen(client.get_business_profile(&args.who("who")?).await.map_err(no)?),
        "catalog" => { let mut options = CatalogOptions::default(); options.limit = args.number("count").unwrap_or(10).clamp(1, 50) as u32; seen(client.business().get_catalog(&args.who("who")?, &options).await.map_err(no)?) }
        "collections" => seen(client.business().get_collections(&args.who("who")?, &CollectionOptions::default()).await.map_err(no)?),
        "order" => seen(client.business().get_order(&args.who("who")?, args.text("order")?, args.text("token")?).await.map_err(no)?),
        "my_business" => {
            let own = |key: &str| args.maybe(key).map(str::to_owned);
            let update = BusinessProfileUpdate { description: own("about"), address: own("address"), email: own("email"), websites: (!raw["websites"].is_null()).then(|| args.list("websites")), ..Default::default() };
            client.business().update_profile(&update).await.map_err(no)?;
            done()
        }
        "agents" => seen(client.chat_assignments().agents().await.map_err(no)?),
        "assign_chat" => { let chat = args.who("chat")?; match args.maybe("agent") { Some(agent) => client.chat_assignments().assign_chat(&chat, agent).await, None => client.chat_assignments().unassign_chat(&chat).await }.map_err(no)?; done() }
        "limits" => { let (lock, cap) = (client.mex().fetch_reachout_timelock().await.map_err(no)?, client.mex().fetch_new_chat_message_capping_info().await.map_err(no)?); seen((lock, cap)) }
        "security_code" => json!({ "code": client.signal().security_code(&args.who("who")?, whatsapp_rust::SecurityCodeVersion::V3).await.map_err(no)? }),
        _ => return Err(format!("“{name}” is listed but not built.")),
    })
}

/// The code in an invitation, also when the whole link is given.
fn code(text: &str) -> &str {
    text.trim_end_matches('/').rsplit('/').next().unwrap_or(text).split('?').next().unwrap_or(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_of_files_stay_in_their_folder() {
        assert_eq!((safe("../../a:b.exe").as_str(), safe("..").as_str(), safe("CV Budi.pdf").as_str()), ("_.._a_b.exe", "file", "CV Budi.pdf"));
        assert_eq!((code("https://chat.whatsapp.com/AbC?x=1"), code("AbC")), ("AbC", "AbC"));
    }

    #[test]
    fn a_file_is_described_before_it_is_loaded() {
        let mut film = wa::Message::default();
        film.video_message = MessageField::some({
            let mut x = wa::message::VideoMessage::default();
            (x.seconds, x.file_length, x.jpeg_thumbnail) = (Some(65), Some(9), Some(vec![1, 2]));
            x
        });
        let (about, small) = glance(&film);
        assert_eq!((&about["seconds"], &about["loops"], small), (&json!(65), &json!(false), Some(vec![1, 2])));
        assert_eq!(glance(&wa::Message::default()), (json!({}), None));
    }

    #[test]
    fn every_listed_action_is_built() {
        let source = include_str!("deeds.rs");
        for (name, _) in DEEDS {
            assert!(source.contains(&format!("\n        \"{name}\" =>")), "{name}");
        }
    }
}
