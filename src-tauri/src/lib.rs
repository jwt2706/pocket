use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc::{self, Sender},
        Arc, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, State};

const SYNC_PORT: u16 = 38152;
const MAX_FRAME_SIZE: usize = 64 * 1024 * 1024;
const MAX_SECRET_SIZE: usize = 128;
const MAX_ACTIVE_CONNECTIONS: usize = 8;
static REQUEST_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Default)]
struct SyncRuntime {
    running: Arc<AtomicBool>,
    pending: Arc<Mutex<HashMap<String, Sender<String>>>>,
    secret: Arc<Mutex<String>>,
    active_connections: Arc<AtomicU64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SyncRequestEvent {
    request_id: String,
    remote_address: String,
    payload: String,
}

fn read_frame(stream: &mut TcpStream, max_size: usize) -> Result<String, String> {
    let mut length_bytes = [0; 4];
    stream
        .read_exact(&mut length_bytes)
        .map_err(|error| error.to_string())?;
    let length = u32::from_be_bytes(length_bytes) as usize;
    if length > max_size {
        return Err("Sync frame exceeds the size limit".to_string());
    }

    let mut bytes = vec![0; length];
    stream
        .read_exact(&mut bytes)
        .map_err(|error| error.to_string())?;
    String::from_utf8(bytes).map_err(|error| error.to_string())
}

fn write_frame(stream: &mut TcpStream, value: &str, max_size: usize) -> Result<(), String> {
    let bytes = value.as_bytes();
    if bytes.len() > max_size {
        return Err("Sync frame exceeds the size limit".to_string());
    }
    let length = u32::try_from(bytes.len()).map_err(|error| error.to_string())?;
    stream
        .write_all(&length.to_be_bytes())
        .map_err(|error| error.to_string())?;
    stream.write_all(bytes).map_err(|error| error.to_string())
}

fn is_tailscale_peer(address: SocketAddr) -> bool {
    match address.ip() {
        IpAddr::V4(ip) => {
            let octets = ip.octets();
            octets[0] == 100 && (64..=127).contains(&octets[1])
        }
        IpAddr::V6(_) => false,
    }
}

fn remove_pending(pending: &Mutex<HashMap<String, Sender<String>>>, id: &str) {
    match pending.lock() {
        Ok(mut requests) => {
            requests.remove(id);
        }
        Err(error) => eprintln!("Sync request state is unavailable: {error}"),
    }
}

fn handle_sync_connection(
    mut stream: TcpStream,
    remote_address: SocketAddr,
    secret: String,
    app: tauri::AppHandle,
    pending: Arc<Mutex<HashMap<String, Sender<String>>>>,
) {
    let result = (|| {
        stream
            .set_read_timeout(Some(Duration::from_secs(300)))
            .map_err(|error| error.to_string())?;
        stream
            .set_write_timeout(Some(Duration::from_secs(300)))
            .map_err(|error| error.to_string())?;

        if !is_tailscale_peer(remote_address) {
            return Err("Sync connections are only accepted from Tailscale addresses".to_string());
        }
        if read_frame(&mut stream, MAX_SECRET_SIZE)? != secret {
            return Err("Invalid pairing secret".to_string());
        }
        let payload = read_frame(&mut stream, MAX_FRAME_SIZE)?;
        let id = format!(
            "{}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos(),
            REQUEST_ID.fetch_add(1, Ordering::Relaxed)
        );
        let (sender, receiver) = mpsc::channel();
        pending
            .lock()
            .map_err(|_| "Sync request state is unavailable".to_string())?
            .insert(id.clone(), sender);

        let event = SyncRequestEvent {
            request_id: id.clone(),
            remote_address: remote_address.ip().to_string(),
            payload,
        };
        if let Err(error) = app.emit("sync-request", event) {
            remove_pending(&pending, &id);
            return Err(error.to_string());
        }

        let response = match receiver.recv_timeout(Duration::from_secs(300)) {
            Ok(response) => response,
            Err(error) => {
                remove_pending(&pending, &id);
                return Err(format!("Sync request timed out: {error}"));
            }
        };
        remove_pending(&pending, &id);
        write_frame(&mut stream, &response, MAX_FRAME_SIZE)
    })();

    if let Err(error) = result {
        let _ = write_frame(
            &mut stream,
            &serde_json::json!({ "error": error }).to_string(),
            MAX_FRAME_SIZE,
        );
    }
}

#[tauri::command]
fn start_sync_listener(
    secret: String,
    app: tauri::AppHandle,
    runtime: State<'_, SyncRuntime>,
) -> Result<Vec<String>, String> {
    if secret.len() < 20 || secret.len() > MAX_SECRET_SIZE {
        return Err("Invalid pairing secret".to_string());
    }
    let addresses = tailscale_addresses()?;
    *runtime
        .secret
        .lock()
        .map_err(|_| "Sync listener state is unavailable".to_string())? = secret;
    if runtime.running.swap(true, Ordering::SeqCst) {
        return Ok(addresses);
    }

    let listener = match TcpListener::bind(("0.0.0.0", SYNC_PORT)) {
        Ok(listener) => listener,
        Err(error) => {
            runtime.running.store(false, Ordering::SeqCst);
            return Err(format!("Unable to start sync listener: {error}"));
        }
    };
    if let Err(error) = listener.set_nonblocking(true) {
        runtime.running.store(false, Ordering::SeqCst);
        return Err(format!("Unable to configure sync listener: {error}"));
    }

    let running = Arc::clone(&runtime.running);
    let pending = Arc::clone(&runtime.pending);
    let active_secret = Arc::clone(&runtime.secret);
    let active_connections = Arc::clone(&runtime.active_connections);
    thread::spawn(move || {
        while running.load(Ordering::SeqCst) {
            match listener.accept() {
                Ok((stream, address)) => {
                    if active_connections.fetch_add(1, Ordering::SeqCst)
                        >= MAX_ACTIVE_CONNECTIONS as u64
                    {
                        active_connections.fetch_sub(1, Ordering::SeqCst);
                        drop(stream);
                        continue;
                    }
                    let app = app.clone();
                    let secret = Arc::clone(&active_secret);
                    let pending = Arc::clone(&pending);
                    let active_connections = Arc::clone(&active_connections);
                    thread::spawn(move || {
                        match secret.lock().map(|value| value.clone()) {
                            Ok(expected_secret) => {
                                handle_sync_connection(stream, address, expected_secret, app, pending)
                            }
                            Err(error) => {
                                eprintln!("Sync listener secret is unavailable: {error}");
                            }
                        }
                        active_connections.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                    thread::sleep(Duration::from_millis(150));
                }
                Err(_) => {
                    thread::sleep(Duration::from_millis(500));
                }
            }
        }
    });

    Ok(addresses)
}

#[tauri::command]
fn stop_sync_listener(runtime: State<'_, SyncRuntime>) {
    runtime.running.store(false, Ordering::SeqCst);
}

#[tauri::command]
async fn send_sync_request(address: String, secret: String, payload: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || send_sync_request_blocking(address, secret, payload))
        .await
        .map_err(|error| format!("Sync client task failed: {error}"))?
}

fn send_sync_request_blocking(address: String, secret: String, payload: String) -> Result<String, String> {
    if secret.len() < 20 || secret.len() > MAX_SECRET_SIZE {
        return Err("Invalid pairing secret".to_string());
    }
    let socket_address: SocketAddr = format!("{address}:{SYNC_PORT}")
        .parse()
        .map_err(|error| format!("Invalid peer address: {error}"))?;
    if !is_tailscale_peer(socket_address) {
        return Err("The peer address is not a Tailscale IPv4 address".to_string());
    }

    let mut stream = TcpStream::connect_timeout(&socket_address, Duration::from_secs(10))
        .map_err(|error| format!("Unable to connect to peer: {error}"))?;
    stream
        .set_read_timeout(Some(Duration::from_secs(300)))
        .map_err(|error| error.to_string())?;
    stream
        .set_write_timeout(Some(Duration::from_secs(300)))
        .map_err(|error| error.to_string())?;
    write_frame(&mut stream, &secret, MAX_SECRET_SIZE)?;
    write_frame(&mut stream, &payload, MAX_FRAME_SIZE)?;
    read_frame(&mut stream, MAX_FRAME_SIZE)
}

#[tauri::command]
fn respond_sync_request(
    request_id: String,
    response: String,
    runtime: State<'_, SyncRuntime>,
) -> Result<(), String> {
    let sender = runtime
        .pending
        .lock()
        .map_err(|_| "Sync request state is unavailable".to_string())?
        .remove(&request_id)
        .ok_or_else(|| "Sync request has expired".to_string())?;
    sender
        .send(response)
        .map_err(|_| "Sync connection is no longer available".to_string())
}

#[tauri::command]
fn tailscale_addresses() -> Result<Vec<String>, String> {
    let output = Command::new("ip")
        .args(["-o", "-4", "addr", "show"])
        .output()
        .map_err(|error| format!("Unable to inspect network interfaces: {error}"))?;
    if !output.status.success() {
        return Err("Unable to inspect network interfaces".to_string());
    }

    let addresses = String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split_whitespace().collect();
            let inet_index = fields.iter().position(|field| *field == "inet")?;
            let address = fields.get(inet_index + 1)?.split('/').next()?;
            let ip: Ipv4Addr = address.parse().ok()?;
            is_tailscale_peer(SocketAddr::new(IpAddr::V4(ip), SYNC_PORT)).then(|| ip.to_string())
        })
        .collect();
    Ok(addresses)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(SyncRuntime::default())
        .invoke_handler(tauri::generate_handler![
            start_sync_listener,
            stop_sync_listener,
            send_sync_request,
            respond_sync_request,
            tailscale_addresses
        ])
        .run(tauri::generate_context!())
        .expect("error while running Pocket");
}
