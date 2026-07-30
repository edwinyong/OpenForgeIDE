use std::{collections::HashMap, io::{Read, Write}, sync::Arc, thread};
use parking_lot::Mutex;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use uuid::Uuid;
use crate::models::TerminalOutput;

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
}

#[derive(Default)]
pub struct TerminalManager {
    sessions: Mutex<HashMap<String, Session>>,
}

impl TerminalManager {
    pub fn create<F>(&self, cwd: String, emit: F) -> Result<String, String>
    where F: Fn(TerminalOutput) + Send + 'static {
        let system = native_pty_system();
        let pair = system.openpty(PtySize { rows: 30, cols: 120, pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())?;
        let shell = default_shell();
        let mut command = CommandBuilder::new(shell);
        command.cwd(cwd);
        let mut child = pair.slave.spawn_command(command).map_err(|e| e.to_string())?;
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = Arc::new(Mutex::new(pair.master.take_writer().map_err(|e| e.to_string())?));
        let id = Uuid::new_v4().to_string();
        let event_id = id.clone();
        thread::spawn(move || {
            let mut buffer = [0_u8; 8192];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => {
                        let data = String::from_utf8_lossy(&buffer[..count]).to_string();
                        emit(TerminalOutput { session_id: event_id.clone(), data, exited: false });
                    }
                    Err(_) => break,
                }
            }
            let _ = child.wait();
            emit(TerminalOutput { session_id: event_id, data: "\r\n[process exited]\r\n".into(), exited: true });
        });
        self.sessions.lock().insert(id.clone(), Session { master: pair.master, writer });
        Ok(id)
    }

    pub fn write(&self, id: &str, data: &str) -> Result<(), String> {
        let sessions = self.sessions.lock();
        let session = sessions.get(id).ok_or_else(|| "Unknown terminal session".to_string())?;
        let mut writer = session.writer.lock();
        writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let sessions = self.sessions.lock();
        let session = sessions.get(id).ok_or_else(|| "Unknown terminal session".to_string())?;
        session.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 }).map_err(|e| e.to_string())
    }

    pub fn close(&self, id: &str) {
        self.sessions.lock().remove(id);
    }
}

fn default_shell() -> String {
    #[cfg(target_os = "windows")]
    { std::env::var("COMSPEC").unwrap_or_else(|_| "powershell.exe".to_string()) }
    #[cfg(not(target_os = "windows"))]
    { std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".to_string()) }
}
