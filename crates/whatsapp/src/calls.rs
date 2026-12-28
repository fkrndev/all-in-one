//! Voice calls, one at a time. The sound comes from and goes to channels, so a microphone that is missing or pulled out never ends a call:
//! whoever fills the channel sends silence meanwhile.

use crate::{Shared, WhatsApp, book::Outcome};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;
use whatsapp_rust::prelude::*;
use whatsapp_rust::voip::{CallEvent, CallHandle};
use whatsapp_rust::wacore::types::call::{CallAction, IncomingCall};
use whatsapp_rust::wacore::voip_control::CallPhase;

/// Pieces of 960 samples, 16 kHz and mono: 60 ms.
pub type Sound = Vec<i16>;
pub const PIECE: usize = 960;

/// The two ends of a call on this computer.
pub struct Ends {
    pub microphone: async_channel::Receiver<Sound>,
    pub speaker: async_channel::Sender<Sound>,
}

/// WhatsApp stops ringing after about this long; one that never says so must not ring for ever.
const RINGS: Duration = Duration::from_secs(75);

pub(crate) struct Call {
    id: String,
    chat: String,
    name: String,
    /// `ringing` (someone calls), `calling`, `reached` (their phone rings), `connecting` or `on`.
    state: &'static str,
    video: bool,
    muted: bool,
    offer: Option<Arc<IncomingCall>>,
    handle: Option<Arc<CallHandle>>,
}

impl Shared {
    pub(crate) fn line(&self) -> Value {
        self.call.lock().unwrap().as_ref().map_or_else(|| json!({ "news": "line", "state": "off" }), |c| json!({ "news": "line", "state": c.state, "chat": c.chat, "name": c.name, "video": c.video, "muted": c.muted }))
    }

    fn put(&self, call: Call) -> Outcome<()> {
        {
            let mut now = self.call.lock().unwrap();
            if now.is_some() {
                return Err("There is already a call.".into());
            }
            *now = Some(call);
        }
        self.tell(self.line());
        Ok(())
    }

    /// Changes the call `id`, unless it is over. Whether it still was there.
    fn turn_to(&self, id: &str, edit: impl FnOnce(&mut Call)) -> bool {
        let there = self.call.lock().unwrap().as_mut().filter(|c| c.id == id).map(edit).is_some();
        if there {
            self.tell(self.line());
        }
        there
    }

    /// Ends the call `id` here. `why` is shown to the user.
    fn over(&self, id: &str, why: &str) -> Option<Call> {
        let gone = self.call.lock().unwrap().take_if(|c| c.id == id)?;
        self.tell(json!({ "news": "line", "state": "off", "chat": gone.chat, "name": gone.name, "note": why, "missed": gone.state == "ringing" && why == "Missed call" }));
        Some(gone)
    }
}

/// Signaling of calls: someone calls, or stops calling.
pub(crate) async fn heed(shared: &Arc<Shared>, client: &Arc<Client>, one: &IncomingCall) {
    let id = one.action.call_id().to_owned();
    match &one.action {
        CallAction::Offer { caller_pn, is_video, group_jid, .. } => {
            if one.offline || one.call_ended {
                return;
            }
            let from = caller_pn.as_ref().unwrap_or(&one.from).to_non_ad_string();
            let (chat, name) = (shared.book.real(&from), shared.book.name(&from));
            if group_jid.is_some() {
                shared.tell(json!({ "news": "call", "name": name, "text": "Calls a group. Answer on your phone." }));
                return;
            }
            let call = Call { id: id.clone(), chat, name: name.clone(), state: "ringing", video: *is_video, muted: false, offer: Some(Arc::new(one.clone())), handle: None };
            if shared.put(call).is_err() {
                shared.tell(json!({ "news": "call", "name": name, "text": "Calls you while you are in a call. Your phone rings as well." }));
                return;
            }
            let shared = shared.clone();
            tokio::spawn(async move {
                tokio::time::sleep(RINGS).await;
                let rings = shared.call.lock().unwrap().as_ref().is_some_and(|c| c.id == id && c.state == "ringing");
                if rings {
                    shared.over(&id, "Missed call");
                }
            });
        }
        CallAction::Terminate { .. } | CallAction::Reject { .. } => {
            let state = shared.call.lock().unwrap().as_ref().filter(|c| c.id == id).map(|c| c.state);
            match state {
                Some("ringing") => drop(shared.over(&id, "Missed call")),
                // The media task ends by itself; this only makes it quicker to see.
                Some(state) => {
                    let gone = shared.over(&id, if state == "on" { "Call ended" } else { "Declined" });
                    if let Some(handle) = gone.and_then(|c| c.handle) {
                        handle.hangup_local().await;
                    }
                }
                None => {}
            }
        }
        CallAction::PreAccept { .. } => drop(shared.turn_to(&id, |c| if c.state == "calling" { c.state = "reached"; })),
        _ => {}
    }
    let _ = client;
}

/// Answered or declined on another device.
pub(crate) fn elsewhere(shared: &Shared, id: &str) {
    shared.over(id, "Answered or declined on another device");
}

/// Follows a call until it is over.
fn follow(shared: Arc<Shared>, handle: Arc<CallHandle>) {
    let id = handle.call_id().to_owned();
    tokio::spawn(async move {
        let mut events = handle.take_events();
        let mut trouble = "";
        let mut tick = tokio::time::interval(Duration::from_millis(400));
        loop {
            tokio::select! {
                () = handle.wait_ended() => break,
                Ok(event) = async { match &mut events { Some(events) => events.recv().await, None => std::future::pending().await } } => match event {
                    CallEvent::MediaConnected => drop(shared.turn_to(&id, |c| c.state = "on")),
                    CallEvent::RelayAllocateFailed(_) | CallEvent::RelayAllocateTimedOut | CallEvent::MediaSetupFailed(_) | CallEvent::RelayReconnectTimedOut => trouble = "The sound could not be connected",
                    CallEvent::AudioFormatMismatch { .. } => trouble = "Their phone uses a sound format this app does not have",
                    CallEvent::PeerMuteChanged { muted, .. } => shared.tell(json!({ "news": "line-heard", "muted": muted })),
                    CallEvent::AudioSilent { .. } => shared.tell(json!({ "news": "line-heard", "silent": true })),
                    _ => {}
                },
                _ = tick.tick() => {
                    let next = match handle.phase() {
                        Some(CallPhase::Ringing) => "reached",
                        Some(CallPhase::Connecting | CallPhase::Active) if handle.media_connected() => "on",
                        Some(CallPhase::Connecting | CallPhase::Active) => "connecting",
                        Some(CallPhase::Ended) => break,
                        _ => continue,
                    };
                    let now = shared.call.lock().unwrap().as_ref().filter(|c| c.id == id).map(|c| c.state);
                    match now {
                        None => break,
                        // A call that is on stays on while the connection is made anew.
                        Some(now) if now != next && now != "on" => drop(shared.turn_to(&id, |c| c.state = next)),
                        _ => {}
                    }
                }
            }
        }
        let on = shared.call.lock().unwrap().as_ref().is_some_and(|c| c.id == id && c.state == "on");
        shared.over(&id, if !trouble.is_empty() { trouble } else if on { "Call ended" } else { "No answer" });
        handle.hangup_local().await;
    });
}

impl WhatsApp {
    pub fn line(&self) -> Value {
        self.shared.line()
    }

    /// Calls the person of a chat.
    pub async fn call(&self, chat: &str, ends: Ends) -> Outcome<()> {
        let chat = self.shared.book.find(chat)?;
        if !(chat.ends_with("@s.whatsapp.net") || chat.ends_with("@lid")) {
            return Err("Only one person can be called here. Groups can be called on the phone.".into());
        }
        // A second attempt to the same person can start before the first one has finished dialing.
        static DIAL: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let making = format!("dialing-{}", DIAL.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
        let call = Call { id: making.clone(), chat: chat.clone(), name: self.shared.book.name(&chat), state: "calling", video: false, muted: false, offer: None, handle: None };
        if self.pretend.is_some() {
            return self.shared.put(call);
        }
        let client = self.client().await?;
        let peer: Jid = chat.parse().map_err(|_| "This is not an address that can be called.".to_owned())?;
        self.shared.put(call)?;
        let started = client.voip().call(&peer).audio_opus(ends.microphone, ends.speaker).start().await;
        let handle = match started {
            Ok(handle) => Arc::new(handle),
            Err(e) => {
                self.shared.over(&making, "The call could not be started");
                return Err(format!("The call could not be started: {e}"));
            }
        };
        let kept = handle.clone();
        // The user may have hung up while it was being set up.
        if self.shared.turn_to(&making, |c| { c.id = kept.call_id().to_owned(); c.handle = Some(kept); }) { follow(self.shared.clone(), handle); } else { handle.terminate().await; }
        Ok(())
    }

    pub async fn answer(&self, ends: Ends) -> Outcome<()> {
        let (id, offer) = {
            let mut now = self.shared.call.lock().unwrap();
            let call = now.as_mut().filter(|c| c.state == "ringing").ok_or("Nobody is calling now.")?;
            call.state = "connecting";
            (call.id.clone(), call.offer.clone())
        };
        self.shared.tell(self.shared.line());
        let Some(offer) = offer.filter(|_| self.pretend.is_none()) else {
            self.shared.turn_to(&id, |c| c.state = "on");
            return Ok(());
        };
        let client = match self.client().await {
            Ok(client) => client,
            Err(e) => {
                self.shared.over(&id, "Not connected");
                return Err(e);
            }
        };
        let started = client.voip().accept(&offer).audio_opus(ends.microphone, ends.speaker).start().await;
        match started {
            Ok(handle) => {
                let (handle, kept) = { let handle = Arc::new(handle); (handle.clone(), handle) };
                if self.shared.turn_to(&id, |c| c.handle = Some(kept)) { follow(self.shared.clone(), handle); } else { handle.terminate().await; }
                Ok(())
            }
            Err(e) => {
                self.shared.over(&id, "The call could not be answered");
                Err(format!("The call could not be answered: {e}"))
            }
        }
    }

    /// Declines a call that rings, or hangs up.
    pub async fn hang_up(&self) -> Outcome<()> {
        let Some(call) = ({ self.shared.call.lock().unwrap().take() }) else { return Ok(()) };
        self.shared.tell(json!({ "news": "line", "state": "off", "chat": call.chat, "name": call.name, "note": if call.state == "ringing" { "Declined" } else { "Call ended" } }));
        if let Some(handle) = call.handle {
            handle.terminate().await;
        } else if let Some(offer) = call.offer.filter(|_| self.pretend.is_none()) {
            self.client().await?.voip().reject(&offer).await.map_err(|e| format!("The call could not be declined: {e}"))?;
        }
        Ok(())
    }

    pub async fn mute(&self, on: bool) -> Outcome<()> {
        let handle = {
            let mut now = self.shared.call.lock().unwrap();
            let call = now.as_mut().ok_or("There is no call.")?;
            call.muted = on;
            call.handle.clone()
        };
        self.shared.tell(self.shared.line());
        // The sound is silenced here as well, so this only tells the others.
        if let Some(handle) = handle {
            let _ = handle.set_muted(on).await;
        }
        Ok(())
    }

    /// For tests: someone calls.
    pub fn pretend_ring(&self, chat: &str) -> Outcome<()> {
        if self.pretend.is_none() {
            return Err("Only for tests.".into());
        }
        let name = self.shared.book.name(chat);
        self.shared.put(Call { id: "pretend".into(), chat: chat.into(), name, state: "ringing", video: false, muted: false, offer: None, handle: None })
    }
}
