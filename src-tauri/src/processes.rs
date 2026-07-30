use std::{collections::HashMap, process::Stdio, sync::Arc};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tokio::{io::{AsyncBufReadExt, BufReader}, process::{Child, Command}};
use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;
use crate::security;

#[derive(Default)] pub struct ProcessManager(pub Arc<Mutex<HashMap<String, Child>>>);
#[derive(Deserialize)] #[serde(rename_all="camelCase")] pub struct ProcessSpec { pub program:String, pub args:Vec<String>, pub cwd:String, pub kind:Option<String> }
#[derive(Serialize,Clone)] #[serde(rename_all="camelCase")] pub struct ProcessStarted { pub id:String, pub kind:String }

#[tauri::command]
pub async fn start_managed_process(app:AppHandle, state:State<'_,ProcessManager>, root:String, spec:ProcessSpec)->Result<ProcessStarted,String>{
 let cwd=security::existing_path_in_root(&root,&spec.cwd)?;
 let mut cmd=Command::new(&spec.program); cmd.args(&spec.args).current_dir(cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
 let mut child=cmd.spawn().map_err(|e|e.to_string())?; let id=Uuid::new_v4().to_string(); let kind=spec.kind.unwrap_or_else(||"process".into());
 if let Some(stdout)=child.stdout.take(){ let app2=app.clone(); let id2=id.clone(); tauri::async_runtime::spawn(async move { let mut lines=BufReader::new(stdout).lines(); while let Ok(Some(line))=lines.next_line().await { let _=app2.emit("managed-process-output",serde_json::json!({"id":id2,"stream":"stdout","data":line})); }}); }
 if let Some(stderr)=child.stderr.take(){ let app2=app.clone(); let id2=id.clone(); tauri::async_runtime::spawn(async move { let mut lines=BufReader::new(stderr).lines(); while let Ok(Some(line))=lines.next_line().await { let _=app2.emit("managed-process-output",serde_json::json!({"id":id2,"stream":"stderr","data":line})); }}); }
 state.0.lock().insert(id.clone(),child); Ok(ProcessStarted{id,kind})
}
#[tauri::command] pub fn stop_managed_process(state:State<'_,ProcessManager>,id:String)->Result<(),String>{ if let Some(mut c)=state.0.lock().remove(&id){ c.start_kill().map_err(|e|e.to_string())?;} Ok(()) }
