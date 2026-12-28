use super::*;
use tokio::io::{DuplexStream, Lines, ReadHalf, WriteHalf, duplex, split};

/// A stand-in for Devin at the other end of the pipe.
struct Fake {
    lines: Lines<BufReader<ReadHalf<DuplexStream>>>,
    out: WriteHalf<DuplexStream>,
}

impl Fake {
    async fn read(&mut self) -> Value {
        let line = self.lines.next_line().await.unwrap().expect("client closed");
        serde_json::from_str(&line).unwrap()
    }
    async fn write(&mut self, message: Value) {
        self.raw(&format!("{message}\n")).await;
    }
    async fn raw(&mut self, text: &str) {
        self.out.write_all(text.as_bytes()).await.unwrap();
    }
}

fn connect() -> (Client, Fake, mpsc::UnboundedReceiver<Event>) {
    let (ours, theirs) = duplex(64);
    let (reader, writer) = split(ours);
    let (tx, events) = mpsc::unbounded_channel();
    let client = Client::new(reader, writer, move |e| {
        let _ = tx.send(e);
    });
    let (reader, out) = split(theirs);
    (client, Fake { lines: BufReader::new(reader).lines(), out }, events)
}

#[tokio::test]
async fn answers_reach_the_right_request_even_out_of_order() {
    let (client, mut fake, _events) = connect();
    let (a, b, ()) = tokio::join!(
        client.request("a", json!({ "n": 1 })),
        client.request("b", json!({})),
        async {
            let first = fake.read().await;
            let second = fake.read().await;
            assert_eq!((&first["method"], &first["params"]["n"]), (&json!("a"), &json!(1)));
            fake.write(json!({ "id": second["id"], "result": "for b" })).await;
            fake.write(json!({ "id": first["id"], "result": "for a" })).await;
        }
    );
    assert_eq!((a.unwrap(), b.unwrap()), (json!("for a"), json!("for b")));
}

#[tokio::test]
async fn agent_errors_keep_their_details() {
    let (client, mut fake, _events) = connect();
    let (result, ()) = tokio::join!(client.request("x", json!({})), async {
        let request = fake.read().await;
        fake.write(json!({ "id": request["id"], "error": { "code": -32000, "message": "Authentication required", "data": "expired" } })).await;
    });
    let error = result.unwrap_err();
    assert_eq!(error, Error::Rpc { code: -32000, message: "Authentication required: expired".into() });
    assert!(error.to_string().contains("devin auth login"));
}

#[tokio::test]
async fn updates_arrive_in_order_and_noise_is_ignored() {
    let (_client, mut fake, mut events) = connect();
    fake.raw("not json\n\n").await;
    fake.write(json!({ "method": "_cognition.ai/mcp/serversChanged", "params": {} })).await;
    assert_eq!(events.recv().await, Some(Event::Notice { name: "mcp/serversChanged".into(), params: json!({}) }));
    for n in 0..3 {
        fake.write(json!({ "method": "session/update", "params": { "n": n } })).await;
    }
    for n in 0..3 {
        assert_eq!(events.recv().await, Some(Event::Update(json!({ "n": n }))));
    }
}

#[tokio::test]
async fn permission_answers_echo_the_request_id() {
    let (client, mut fake, mut events) = connect();
    for (option, outcome) in [
        (Some("allow_once".to_owned()), json!({ "outcome": "selected", "optionId": "allow_once" })),
        (None, json!({ "outcome": "cancelled" })),
    ] {
        fake.write(json!({ "id": "uuid-1", "method": "session/request_permission", "params": { "p": 1 } })).await;
        let Some(Event::Permission { id, params }) = events.recv().await else { panic!("no permission") };
        assert_eq!(params, json!({ "p": 1 }));
        client.answer_permission(id, option);
        let answer = fake.read().await;
        assert_eq!((&answer["id"], &answer["result"]["outcome"]), (&json!("uuid-1"), &outcome));
    }
}

#[tokio::test]
async fn questions_keep_their_order_and_get_an_answer() {
    let (client, mut fake, mut events) = connect();
    fake.raw(r#"{"id":7,"method":"elicitation/create","params":{"requestedSchema":{"properties":{"z":1,"a":2}}}}"#).await;
    fake.raw("\n").await;
    let Some(Event::Question { id, params }) = events.recv().await else { panic!("no question") };
    let names: Vec<_> = params["requestedSchema"]["properties"].as_object().unwrap().keys().cloned().collect();
    assert_eq!(names, ["z", "a"]);
    client.answer_question(id, json!({ "action": "accept", "content": { "z": "x" } }));
    let answer = fake.read().await;
    assert_eq!((&answer["id"], &answer["result"]["content"]["z"]), (&json!(7), &json!("x")));
}

#[tokio::test]
async fn unknown_agent_requests_are_refused() {
    let (_client, mut fake, _events) = connect();
    fake.write(json!({ "id": 9, "method": "fs/write_text_file", "params": {} })).await;
    let answer = fake.read().await;
    assert_eq!((&answer["id"], &answer["error"]["code"]), (&json!(9), &json!(-32601)));
}

#[tokio::test]
async fn a_dead_agent_fails_waiting_and_later_requests() {
    let (client, mut fake, mut events) = connect();
    let (result, ()) = tokio::join!(client.request("x", json!({})), async {
        fake.read().await;
        drop(fake);
    });
    assert_eq!(result, Err(Error::Closed));
    assert_eq!(events.recv().await, Some(Event::Closed));
    assert!(client.is_closed());
    assert_eq!(client.request("y", json!({})).await, Err(Error::Closed));
}

#[tokio::test]
async fn a_missing_program_is_reported() {
    let result = Agent::start(tokio::process::Command::new("program-that-does-not-exist"), false, |_| {}, |_| {}).await;
    assert!(result.err().unwrap().contains("program-that-does-not-exist"));
}
