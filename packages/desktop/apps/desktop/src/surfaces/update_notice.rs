//! What a window says about an update nobody asked it to look for.
//!
//! - Update Ready (Restart Now, Later) once a check in the background has a release staged, and
//!   Update Available for one this install cannot put in place by itself. It is the toast a
//!   check someone asked for ends in (`updater_progress.rs`), offered once per version in each
//!   window; the titlebar pill stays for as long as the update waits.
//! - Updated to <version>, once, when the updater starts in a later version than the one that
//!   last ran in this profile: after Restart Now, an install on quit, or a newer copy dragged
//!   into Applications. A profile with no version noted, and an older copy put back, say nothing.
//! - Which version another process installed has already woken the `updater` plugin.
//!
//! Deliberate difference from upstream, which leaves an update found in the background to the
//! titlebar pill: a pill that appears beside the window's title says too little about a restart
//! that takes a second, and nothing at all after it.

use opencode_feature_updater::RunStanding;
use opencode_plugin_spec::{UpdaterPhase, UpdaterState};
use rune::Tx;

use super::progress::{self, Watch};
use super::{UPDATER, build_version, state_record};
use crate::App;
use crate::status_toast::{self, Entry};

/// The offer this window makes for a release the updater staged without being asked.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum Offer {
    #[default]
    None,
    /// Toast `toast` offers `version`.
    Showing { version: String, toast: u64 },
    /// `version` was answered here (a button, its ×, Escape) or said by a check someone asked
    /// for: this window does not offer it again.
    Answered { version: String },
}

#[derive(Debug)]
enum OfferEvent {
    /// The updater has `version` ready to install or to download; `watched` while a check
    /// someone asked for is under way, whose own toast says so.
    Ready { version: String, watched: bool },
    /// Toast `toast` is up for `version`.
    Shown { version: String, toast: u64 },
    /// A check someone asked for said `version` in its own toast.
    Reported(String),
    /// The updater has nothing to offer now: it installs, or found the install current.
    Withdrawn,
    /// Toast `id` left the stack.
    Closed(u64),
}

#[derive(Debug)]
enum OfferEffect {
    None,
    /// Offer `version`, in place of toast `replaces` when an older offer shows.
    Show { version: String, replaces: Option<u64> },
    Dismiss(u64),
}

fn step_offer(state: &mut Offer, event: OfferEvent) -> OfferEffect {
    let showing = match state {
        Offer::Showing { toast, .. } => Some(*toast),
        Offer::None | Offer::Answered { .. } => None,
    };
    match event {
        OfferEvent::Ready { version, watched } => {
            if matches!(state, Offer::Showing { version: v, .. } | Offer::Answered { version: v } if *v == version) {
                return OfferEffect::None;
            }
            if !watched {
                return OfferEffect::Show { version, replaces: showing };
            }
            *state = Offer::Answered { version };
            showing.map_or(OfferEffect::None, OfferEffect::Dismiss)
        }
        OfferEvent::Reported(version) => {
            *state = Offer::Answered { version };
            showing.map_or(OfferEffect::None, OfferEffect::Dismiss)
        }
        OfferEvent::Shown { version, toast } => {
            *state = Offer::Showing { version, toast };
            OfferEffect::None
        }
        OfferEvent::Withdrawn => {
            *state = Offer::None;
            showing.map_or(OfferEffect::None, OfferEffect::Dismiss)
        }
        OfferEvent::Closed(id) => {
            if let Offer::Showing { version, toast } = state
                && *toast == id
            {
                *state = Offer::Answered { version: std::mem::take(version) };
            }
            OfferEffect::None
        }
    }
}

pub(super) static OFFER: opencode_kernel::Slot<Offer> = opencode_kernel::Slot::new();

/// Steps the offer and runs what it asks for; `true` when a toast came or went.
fn dispatch_offer(s: &mut App, event: OfferEvent) -> bool {
    let mut state = s.kernel.slots.untracked(&OFFER).clone();
    let effect = step_offer(&mut state, event);
    if state != *s.kernel.slots.untracked(&OFFER) {
        *s.kernel.slots.get_mut(&OFFER) = state;
    }
    match effect {
        OfferEffect::None => false,
        OfferEffect::Dismiss(toast) => {
            status_toast::dismiss_id(s, toast);
            true
        }
        OfferEffect::Show { version, replaces } => {
            if let Some(toast) = replaces {
                status_toast::dismiss_id(s, toast);
            }
            let Some((entry, secs, _)) = opencode_feature_updater::state_view(s).and_then(|view| progress::result_entry(s, view)) else {
                return replaces.is_some();
            };
            let toast = status_toast::show(s, entry, secs);
            dispatch_offer(s, OfferEvent::Shown { version, toast });
            true
        }
    }
}

/// A check someone asked for said in its own toast that `version` is ready or to download.
pub(super) fn reported(s: &mut App, version: &str) {
    dispatch_offer(s, OfferEvent::Reported(version.to_owned()));
}

/// Toast `id` left the stack (a button, its ×, Escape).
pub(super) fn toast_closed(s: &mut App, id: u64) {
    dispatch_offer(s, OfferEvent::Closed(id));
}

/// Whether this window has compared the running version with the one that last ran in its
/// profile.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Arrival {
    #[default]
    Unread,
    Settled,
}

enum ArrivalEvent {
    /// The updater started here, so the profile is this instance's, and its storage is read:
    /// how the running version stands to the one that last ran in it.
    Started(RunStanding),
}

#[derive(Debug, PartialEq, Eq)]
enum ArrivalEffect {
    None,
    /// Note the running version as the one that last ran.
    Record,
    /// Note it, and say Updated to <version>.
    Announce,
}

fn step_arrival(state: &mut Arrival, event: ArrivalEvent) -> ArrivalEffect {
    match (*state, event) {
        (Arrival::Settled, _) => ArrivalEffect::None,
        (Arrival::Unread, ArrivalEvent::Started(standing)) => {
            *state = Arrival::Settled;
            match standing {
                RunStanding::Same => ArrivalEffect::None,
                RunStanding::Unnoted | RunStanding::Other => ArrivalEffect::Record,
                RunStanding::Later => ArrivalEffect::Announce,
            }
        }
    }
}

pub(super) static ARRIVAL: opencode_kernel::Slot<Arrival> = opencode_kernel::Slot::new();

/// Each tick until the updater has started in this window and the storage is read: says Updated
/// to <version> when the profile last ran an earlier one (`true` when it did). The first window
/// to read the profile says it; the others find the running version already noted.
pub(super) fn arrived(s: &mut App, tx: &mut Tx) -> bool {
    if *s.kernel.slots.untracked(&ARRIVAL) == Arrival::Settled
        || s.kernel.slots.untracked(&UPDATER).service().is_none()
        || !opencode_platform::storage::is_ready()
    {
        return false;
    }
    let running = build_version();
    let mut state = *s.kernel.slots.untracked(&ARRIVAL);
    let effect = step_arrival(&mut state, ArrivalEvent::Started(opencode_feature_updater::run_standing(running)));
    *s.kernel.slots.get_mut(&ARRIVAL) = state;
    if effect == ArrivalEffect::None {
        return false;
    }
    opencode_feature_updater::record_run_version(running);
    if effect != ArrivalEffect::Announce {
        return false;
    }
    let title = opencode_i18n::t!("rune.updater.updated", version = running).to_string();
    let entry = Entry { icon: Some(&rune_theme_opencode::icons::CIRCLE_CHECK), ..Entry::new(title, None, false) };
    status_toast::show(s, entry, Some(status_toast::DURATION));
    tx.animated();
    true
}

/// Which version another process installed has already woken this window, so the 10-minute
/// background re-check (`Installed -> Checking -> Installed` for the same version) does not
/// re-wake a dormant `updater` VM and repeat the toast, while a newer `Installed` version or any
/// pill-visible phase wakes it immediately.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) enum InstalledNoticeState {
    #[default]
    None,
    Announced { version: String },
}

enum InstalledNoticeEvent<'a> {
    StateChanged(Option<&'a UpdaterState>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InstalledNoticeEffect {
    None,
    Wake,
}

fn step_installed_notice(state: &mut InstalledNoticeState, event: InstalledNoticeEvent<'_>) -> InstalledNoticeEffect {
    let InstalledNoticeEvent::StateChanged(Some(st)) = event else {
        return InstalledNoticeEffect::None;
    };
    match st.phase {
        UpdaterPhase::Ready | UpdaterPhase::DownloadRequired | UpdaterPhase::Installing => {
            if matches!(state, InstalledNoticeState::Announced { version } if st.version.as_deref() != Some(version.as_str())) {
                *state = InstalledNoticeState::None;
            }
            InstalledNoticeEffect::Wake
        }
        UpdaterPhase::Installed => {
            let Some(v) = st.version.as_deref().filter(|v| !v.is_empty()) else {
                return InstalledNoticeEffect::None;
            };
            match state {
                InstalledNoticeState::Announced { version } if version == v => InstalledNoticeEffect::None,
                _ => {
                    *state = InstalledNoticeState::Announced { version: v.to_owned() };
                    InstalledNoticeEffect::Wake
                }
            }
        }
        UpdaterPhase::Checking | UpdaterPhase::Idle | UpdaterPhase::Error => InstalledNoticeEffect::None,
        UpdaterPhase::Disabled | UpdaterPhase::UpToDate | UpdaterPhase::Downloading => {
            *state = InstalledNoticeState::None;
            InstalledNoticeEffect::None
        }
    }
}

pub(super) static UPDATER_NOTICE: opencode_kernel::Slot<InstalledNoticeState> = opencode_kernel::Slot::new();

/// The updater's view or an answer moved: wakes the `updater` plugin for what it shows, and
/// offers what the updater has ready or takes back an offer it no longer has.
pub(super) fn changed(s: &mut App, tx: &mut Tx) {
    let state = state_record(s);
    let mut notice = s.kernel.slots.untracked(&UPDATER_NOTICE).clone();
    let effect = step_installed_notice(&mut notice, InstalledNoticeEvent::StateChanged(state.as_ref()));
    if notice != *s.kernel.slots.untracked(&UPDATER_NOTICE) {
        *s.kernel.slots.get_mut(&UPDATER_NOTICE) = notice;
    }
    if effect == InstalledNoticeEffect::Wake {
        crate::plugin_host::notify_updater_state_changed(s, tx);
    }
    let Some(state) = state else { return };
    let event = match state.phase {
        UpdaterPhase::Ready | UpdaterPhase::DownloadRequired => {
            let Some(version) = state.version.filter(|v| !v.is_empty()) else { return };
            OfferEvent::Ready { version, watched: !matches!(s.kernel.slots.untracked(&progress::WATCH), Watch::Idle) }
        }
        UpdaterPhase::Installing | UpdaterPhase::Installed | UpdaterPhase::UpToDate | UpdaterPhase::Disabled => OfferEvent::Withdrawn,
        // A re-check, or a newer release on its way in behind the one offered.
        UpdaterPhase::Idle | UpdaterPhase::Checking | UpdaterPhase::Downloading | UpdaterPhase::Error => return,
    };
    if dispatch_offer(s, event) {
        tx.animated();
    }
}
