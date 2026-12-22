//! Recent lists sessions even when they have no open tab. Drag their stable
//! session UID within Rune, leaving the tab strip and pinned-row drags alone.

use std::rc::Rc;

use opencode_kernel::Slot;
use opencode_ui::palette::Pal;
use rune::{DragPayload, El, PayloadHoverPhase};

use crate::App;
use crate::tabs::sections;

struct Session(String);

// Rune owns the gesture, preview, edge scrolling and cancellation. Only the
// currently highlighted destination needs to invalidate the sidebar region.
#[derive(Default)]
pub(super) enum Target {
    #[default]
    Idle,
    Over(Rc<str>),
}

pub(super) static TARGET: Slot<Target> = Slot::new();

impl Target {
    fn over(&self, id: &str) -> bool {
        matches!(self, Self::Over(current) if current.as_ref() == id)
    }

    fn step(&self, id: &Rc<str>, phase: PayloadHoverPhase) -> Option<Self> {
        match phase {
            PayloadHoverPhase::Enter if !self.over(id) => Some(Self::Over(Rc::clone(id))),
            PayloadHoverPhase::Leave if self.over(id) => Some(Self::Idle),
            _ => None,
        }
    }
}

pub(super) fn source(row: El, uid: Rc<str>) -> El {
    row.drag_threshold(if session_view::style::touch_controls() { 8.0 } else { 4.0 })
        // Keep the destination name readable under the pointer.
        .drag_ghost_offset(12.0, 32.0)
        .on_drag_payload(move |s: &App| {
            (!sections::state(s).doc.sections.is_empty()).then(|| DragPayload::new(Session(uid.to_string())))
        })
}

/// The whole block accepts a drop, including its header when folded or empty.
pub(super) fn target(s: &App, p: &Pal, block: El, id: &str) -> El {
    let block = if s.kernel.slots.get(&TARGET).over(id) {
        block.fill(p.accent.alpha(if p.dark { 0.16 } else { 0.12 }))
            .box_shadow(Pal::ring_in(p.accent.alpha(0.32)))
    } else {
        block
    };
    let id: Rc<str> = Rc::from(id);
    let (accept, hover) = (Rc::clone(&id), Rc::clone(&id));
    block
        .accepts_payload(move |s: &App, payload| {
            payload.downcast_ref::<Session>().is_some_and(|session| {
                sections::state(s).doc.section_of(&session.0).is_none_or(|folder| folder.id != accept.as_ref())
            })
        })
        .on_payload_hover(move |s: &mut App, event, tx| {
            if let Some(next) = s.kernel.slots.untracked(&TARGET).step(&hover, event.phase()) {
                *s.kernel.slots.get_mut(&TARGET) = next;
                tx.instant();
            }
        })
        .on_payload_drop_as(move |s: &mut App, session: &Session, _, tx| {
            sections::sessions::add(s, &session.0, &id);
            tx.animated();
        })
}
