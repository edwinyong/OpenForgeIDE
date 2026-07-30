use std::fs; use serde::{Deserialize,Serialize}; use crate::security;
#[derive(Serialize,Deserialize)] #[serde(rename_all="camelCase")] pub struct TrustState{pub trusted:bool}
#[cfg_attr(feature = "tauri-app", tauri::command)] pub fn get_workspace_trust(root:String)->Result<TrustState,String>{let r=security::canonical_root(&root)?;Ok(TrustState{trusted:r.join(".openforge/trusted").exists()})}
#[cfg_attr(feature = "tauri-app", tauri::command)] pub fn set_workspace_trust(root:String,trusted:bool)->Result<(),String>{let r=security::canonical_root(&root)?;let d=r.join(".openforge");fs::create_dir_all(&d).map_err(|e|e.to_string())?;let p=d.join("trusted");if trusted{fs::write(p,b"trusted").map_err(|e|e.to_string())?}else if p.exists(){fs::remove_file(p).map_err(|e|e.to_string())?}Ok(())}
