//! Records a voice message with the microphone. The recording stays in memory until the user sends or drops it.

use crate::loopback;
use serde_json::{Value, json};
use std::time::Duration;
use tauri::State;
use tauri::ipc::{Channel, Response};
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::task::JoinHandle;

/// 15 minutes.
const MOST: usize = loopback::RATE as usize * 2 * 900;

#[derive(Default)]
pub struct Recorder(Mutex<Option<(oneshot::Sender<()>, JoinHandle<Vec<u8>>)>>);

/// `output` receives `{ seconds, level }` about ten times a second, and `{ error }` when the microphone cannot be used.
#[tauri::command]
pub async fn record_voice(recorder: State<'_, Recorder>, output: Channel<Value>) -> Result<(), String> {
    let mut running = recorder.0.lock().await;
    if let Some((_, task)) = running.take() {
        task.abort();
    }
    let (stop, mut stopped) = oneshot::channel();
    let (sound, mut heard) = mpsc::unbounded_channel::<Vec<u8>>();
    let (trouble, mut troubles) = mpsc::unbounded_channel::<&'static str>();
    loopback::microphone(sound, trouble);
    let task = tokio::spawn(async move {
        let (mut all, mut told) = (Vec::new(), 0);
        let mut tick = tokio::time::interval(Duration::from_millis(100));
        loop {
            tokio::select! {
                Some(part) = heard.recv(), if all.len() < MOST => all.extend(part),
                Some(error) = troubles.recv() => {
                    let _ = output.send(json!({ "error": error }));
                    return all;
                }
                _ = tick.tick() => {
                    let news = &all[told..];
                    let sum: f64 = news.chunks_exact(2).map(|x| (f64::from(i16::from_le_bytes([x[0], x[1]])) / 32768.0).powi(2)).sum();
                    let level = (sum / (news.len() / 2).max(1) as f64).sqrt();
                    told = all.len() & !1;
                    if output.send(json!({ "seconds": all.len() as f64 / 2.0 / f64::from(loopback::RATE), "level": level })).is_err() {
                        return all;
                    }
                }
                _ = &mut stopped => return all,
            }
        }
    });
    *running = Some((stop, task));
    Ok(())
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
