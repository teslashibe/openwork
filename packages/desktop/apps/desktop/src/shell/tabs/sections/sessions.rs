//! Folder creation in both sidebars and membership changes in Recent. A session's
//! UID stays the same whether its tab is open or closed. Recent tracks folds by `section:<id>`.

use opencode_i18n::t;
use rune::Tx;

use super::{Section, naming, naming_step, state, state_mut, update};
use crate::App;

fn remember(s: &mut App, created: bool) {
    let before = super::ops::capture_snapshot(s, created, None);
    state_mut(s).history.push(before);
}

/// Session `uid` to the end of section `id`.
pub fn add(s: &mut App, uid: &str, id: &str) {
    let doc = &state(s).doc;
    if doc.get(id).is_none() || doc.section_of(uid).is_some_and(|x| x.id == id) {
        return;
    }
    remember(s, false);
    let uid = uid.to_owned();
    update(s, |d| {
        d.pull(std::slice::from_ref(&uid));
        if let Some(sec) = d.get_mut(id) {
            sec.members.push(uid);
        }
    });
    crate::shell::navigation::state_mut(s).collapsed.remove(&list_id(id));
}

/// The sidebar action creates a folder before the user has picked any sessions.
pub fn new_folder(s: &mut App, tx: &mut Tx) {
    s.close_settings();
    super::clear_selection(s);
    create_folder(s, Vec::new(), tx);
}

pub fn create(s: &mut App, uid: &str, tx: &mut Tx) {
    create_folder(s, vec![uid.to_owned()], tx);
}

fn create_folder(s: &mut App, members: Vec<String>, tx: &mut Tx) {
    naming_step(s, naming::Event::Commit, tx);
    // A new empty folder is tentative until naming finishes. Escape preserves redo.
    if !members.is_empty() {
        remember(s, true);
    }
    let id = crate::windows::store::new_id();
    let name = state(s).doc.unique_name(t!("rune.sections.new"), &id);
    let section = Section { id: id.clone(), name: name.clone(), collapsed: false, members };
    update(s, |d| {
        if !section.members.is_empty() {
            d.pull(&section.members);
        }
        d.sections.push(section);
    });
    naming_step(s, naming::Event::Start { section: &id, text: "", before: &name, created: true }, tx);
    let scroll = if super::on(s) { super::SCROLL_KEY } else { crate::shell::navigation::list::SCROLL_KEY };
    tx.scroll_into_view_in(scroll, super::FIELD);
}

/// Session `uid` out of its section.
pub fn remove(s: &mut App, uid: &str) {
    if state(s).doc.section_of(uid).is_some() {
        remember(s, false);
        let gone = [uid.to_owned()];
        update(s, |d| d.pull(&gone));
    }
}

/// Folds or unfolds section `id` in the Recent sidebar.
pub fn fold(s: &mut App, id: &str) {
    let key = list_id(id);
    let c = &mut crate::shell::navigation::state_mut(s).collapsed;
    if !c.remove(&key) {
        c.insert(key);
    }
}

/// Section `id`'s own id among the Recent sidebar's sections.
pub fn list_id(id: &str) -> String {
    format!("section:{id}")
}
