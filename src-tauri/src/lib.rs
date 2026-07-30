pub mod commands;
pub mod models;
pub mod security;
pub mod terminal;
pub mod indexer;
pub mod patches;
#[cfg(feature = "tauri-app")]
pub mod processes;
pub mod mcp;
pub mod extensions;
pub mod trust;
pub mod history;

#[cfg(feature = "tauri-app")]
use terminal::TerminalManager;
#[cfg(feature = "tauri-app")]
use processes::ProcessManager;

#[cfg(feature = "tauri-app")]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(TerminalManager::default())
        .manage(ProcessManager::default())
        .invoke_handler(tauri::generate_handler![
            commands::open_workspace,
            commands::list_directory,
            commands::read_text_file,
            commands::write_text_file,
            commands::search_workspace,
            commands::find_files,
            commands::git_status,
            commands::git_diff,
            commands::git_stage_all,
            commands::git_commit,
            commands::git_branches,
            commands::git_checkout,
            commands::git_pull,
            commands::git_push,
            commands::github_items,
            commands::save_provider_secret,
            commands::has_provider_secret,
            commands::delete_provider_secret,
            commands::save_github_secret,
            commands::list_models,
            commands::chat_completion,
            commands::create_embeddings,
            commands::agent_completion,
            commands::create_terminal,
            commands::terminal_write,
            commands::terminal_resize,
            commands::close_terminal,
            indexer::rebuild_index,
            indexer::query_index,
            indexer::pending_embedding_chunks,
            indexer::save_code_embeddings,
            indexer::query_semantic_index,
            patches::apply_changes,
            patches::apply_workspace_changes,
            patches::restore_checkpoint,
            patches::list_checkpoints,
            processes::start_managed_process,
            processes::stop_managed_process,
            mcp::list_mcp_servers,
            mcp::save_mcp_servers,
            mcp::search_mcp_registry,
            extensions::list_extensions,
            extensions::search_extensions,
            extensions::install_extension,
            extensions::uninstall_extension,
            trust::get_workspace_trust,
            trust::set_workspace_trust,
            history::create_conversation,
            history::list_conversations,
            history::delete_conversation,
            history::list_messages,
            history::save_message,
            history::mark_message_reverted,
            history::set_message_embedding,
            history::search_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OpenForge IDE");
}
