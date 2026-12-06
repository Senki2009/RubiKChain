//! Test-only TCP gate. It forwards encrypted bytes without modifying the protocol.
use tokio::{
    net::{TcpListener, TcpStream},
    sync::{mpsc, oneshot},
    task::{JoinHandle, JoinSet},
};

pub struct Link {
    pub address: String,
    control: mpsc::Sender<(bool, oneshot::Sender<()>)>,
    task: JoinHandle<()>,
}

impl Link {
    pub async fn new(target: String) -> Self {
        let target: libp2p::Multiaddr = target.parse().unwrap();
        let port = target
            .iter()
            .find_map(|part| match part {
                libp2p::multiaddr::Protocol::Tcp(port) => Some(port),
                _ => None,
            })
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!(
            "/ip4/127.0.0.1/tcp/{}",
            listener.local_addr().unwrap().port()
        );
        let (control, mut changes) = mpsc::channel::<(bool, oneshot::Sender<()>)>(1);
        let task = tokio::spawn(async move {
            let mut connected = true;
            let mut streams = JoinSet::new();
            loop {
                tokio::select! {
                    change = changes.recv() => {
                        let Some((enabled, ack)) = change else { break };
                        connected = enabled;
                        if !enabled {
                            streams.abort_all();
                            while streams.join_next().await.is_some() {}
                        }
                        // Acknowledgement means existing sockets have been dropped.
                        let _ = ack.send(());
                    }
                    incoming = listener.accept() => {
                        let (mut incoming, _) = incoming.unwrap();
                        if connected {
                            streams.spawn(async move {
                                if let Ok(mut outgoing) = TcpStream::connect(("127.0.0.1", port)).await {
                                    let _ = tokio::io::copy_bidirectional(&mut incoming, &mut outgoing).await;
                                }
                            });
                        }
                        // Disabled gate drops every new dial, including bootstrap retries.
                    }
                    _ = streams.join_next(), if !streams.is_empty() => {}
                }
            }
        });
        Self {
            address,
            control,
            task,
        }
    }

    pub async fn set_connected(&self, enabled: bool) {
        let (ack, done) = oneshot::channel();
        self.control.send((enabled, ack)).await.unwrap();
        done.await.unwrap();
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        // JoinSet drops all forwarding tasks when its owner is cancelled.
        self.task.abort();
    }
}
