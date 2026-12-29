//! Records a voice message with the microphone. The recording stays in memory until the user sends or drops it.

use crate::loopback;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::State;
use tauri::ipc::{Channel, Response};
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::task::JoinHandle;
use tokio::time::Instant;

/// 15 minutes.
const MOST: usize = loopback::RATE as usize * 2 * 900;

#[derive(Default)]
pub struct Recorder(Mutex<Option<(oneshot::Sender<()>, JoinHandle<Vec<u8>>)>>);

/// `source` is the chosen microphone, or that of Windows. `output` receives `{ seconds, level, lost }` about ten times a second, and `{ error }` when the microphone cannot be used.
#[tauri::command]
pub async fn record_voice(recorder: State<'_, Recorder>, source: Option<String>, output: Channel<Value>) -> Result<(), String> {
    let mut running = recorder.0.lock().await;
    if let Some((_, task)) = running.take() {
        task.abort();
    }
    let (stop, stopped) = oneshot::channel();
    let source = source.unwrap_or_default();
    let open = move || {
        let (sound, heard) = mpsc::unbounded_channel();
        let (trouble, troubles) = mpsc::unbounded_channel();
        loopback::record(sound, trouble, source.clone());
        (heard, troubles)
    };
    let task = tokio::spawn(listen(open, move |news| output.send(news).is_ok(), stopped, PATIENCE));
    *running = Some((stop, task));
    Ok(())
}

/// How long a microphone may be silent before it counts as lost, how often it is opened again, and when to give up.
#[derive(Clone, Copy)]
struct Patience {
    silent: Duration,
    again: Duration,
    whole: Duration,
}
const PATIENCE: Patience = Patience { silent: Duration::from_secs(2), again: Duration::from_secs(3), whole: Duration::from_secs(30) };

type Ears = (mpsc::UnboundedReceiver<Vec<u8>>, mpsc::UnboundedReceiver<&'static str>);

/// Records until it is stopped. A microphone that drops out midway is opened again, and what was said before stays.
async fn listen(open: impl Fn() -> Ears, mut tell: impl FnMut(Value) -> bool, mut stopped: oneshot::Receiver<()>, patience: Patience) -> Vec<u8> {
    let (mut heard, mut troubles) = open();
    let (mut all, mut told) = (Vec::new(), 0);
    let (mut last, mut lost, mut next) = (Instant::now(), None::<Instant>, Instant::now());
    let mut tick = tokio::time::interval(Duration::from_millis(100));
    loop {
        tokio::select! {
            Some(part) = heard.recv(), if all.len() < MOST => {
                if !part.is_empty() {
                    // The samples stay in step, also when the last piece was cut in the middle of one.
                    if lost.take().is_some() && all.len() % 2 == 1 {
                        all.pop();
                    }
                    last = Instant::now();
                    all.extend(part);
                }
            }
            Some(error) = troubles.recv() => {
                // Before the first sound there is nothing to save, and waiting does not help when Windows forbids it.
                if all.is_empty() || error == "not-allowed" {
                    tell(json!({ "error": error }));
                    return all;
                }
                if lost.is_none() {
                    lost = Some(Instant::now());
                    next = Instant::now() + patience.again / 6;
                }
            }
            _ = tick.tick() => {
                if lost.is_none() && !all.is_empty() && all.len() < MOST && last.elapsed() > patience.silent {
                    lost = Some(Instant::now());
                    next = Instant::now();
                }
                if lost.is_some_and(|since| since.elapsed() > patience.whole) {
                    tell(json!({ "error": "audio-capture" }));
                    return all;
                }
                if lost.is_some() && Instant::now() >= next {
                    (heard, troubles) = open();
                    next = Instant::now() + patience.again;
                }
                let news = &all[told.min(all.len())..];
                let sum: f64 = news.chunks_exact(2).map(|x| (f64::from(i16::from_le_bytes([x[0], x[1]])) / 32768.0).powi(2)).sum();
                let level = (sum / (news.len() / 2).max(1) as f64).sqrt();
                told = all.len() & !1;
                if !tell(json!({ "seconds": all.len() as f64 / 2.0 / f64::from(loopback::RATE), "level": level, "lost": lost.is_some() })) {
                    return all;
                }
            }
            _ = &mut stopped => return all,
        }
    }
}

/// Turns the microphone off and gives what was recorded, as 16-bit samples at 16 kHz.
#[tauri::command]
pub async fn stop_voice(recorder: State<'_, Recorder>) -> Result<Response, String> {
    let Some((stop, task)) = recorder.0.lock().await.take() else { return Ok(Response::new(Vec::new())) };
    let _ = stop.send(());
    let mut all = task.await.map_err(|e| e.to_string())?;
    all.truncate(all.len() & !1);
    Ok(Response::new(all))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex as Lock};

    const QUICK: Patience = Patience { silent: Duration::from_millis(250), again: Duration::from_millis(300), whole: Duration::from_millis(1500) };

    /// A microphone that gives one piece each time it is opened, and then fails or falls silent.
    fn flaky(times: usize, fails: bool) -> (impl Fn() -> Ears, Arc<Lock<usize>>) {
        let count = Arc::new(Lock::new(0));
        let opened = count.clone();
        let kept = Lock::new(Vec::new());
        let open = move || {
            let ((sound, heard), (trouble, troubles)) = (mpsc::unbounded_channel(), mpsc::unbounded_channel());
            let mut n = opened.lock().unwrap();
            *n += 1;
            if *n <= times { sound.send(vec![*n as u8; 100]).unwrap(); }
            if fails { let late = trouble.clone(); tokio::spawn(async move { tokio::time::sleep(Duration::from_millis(50)).await; let _ = late.send("audio-capture"); }); }
            kept.lock().unwrap().push((sound, trouble));
            (heard, troubles)
        };
        (open, count)
    }

    #[tokio::test]
    async fn a_microphone_that_drops_out_loses_nothing() {
        for fails in [true, false] {
            let (open, _) = flaky(3, fails);
            let news = Arc::new(Lock::new(Vec::new()));
            let told = news.clone();
            let (_stop, stopped) = oneshot::channel();
            let all = listen(open, move |x| { told.lock().unwrap().push(x); true }, stopped, QUICK).await;
            assert_eq!(all, [vec![1; 100], vec![2; 100], vec![3; 100]].concat(), "{fails}");
            let news = news.lock().unwrap();
            assert!(news.iter().any(|x| x["lost"] == true) && news.last().unwrap()["error"] == "audio-capture");
        }
    }

    #[tokio::test]
    async fn one_that_never_worked_is_reported_at_once() {
        let (open, count) = flaky(0, true);
        let (_stop, stopped) = oneshot::channel();
        assert!(listen(open, |_| true, stopped, QUICK).await.is_empty());
        assert_eq!(*count.lock().unwrap(), 1);
    }
}
