//! Read-only `ProjectView` projection DTOs for the UI worker boundary.

use std::collections::BTreeMap;

use ff_timeline::engine::Engine;
use ff_timeline::history::History;
use ff_timeline::id::{AssetId, ItemId, ProjectId, SequenceId, TrackId};
use ff_timeline::model::{
    AssetRef, Item, Project, ProjectSettings, Sequence, Track, TrackFlags, TrackKind, Transition,
};
use ff_timeline::time::{Rational, Tick};
use serde::Serialize;

use crate::error::WasmError;

/// Read-only projection of the engine state sent to the UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectView {
    /// Monotonically increasing state revision counter for this session.
    pub revision: u64,
    /// Canonical SHA-256 content hash of the current [`Project`] state.
    pub state_hash: String,
    /// Project schema version.
    pub schema_version: u32,
    /// Unique project identifier.
    pub id: ProjectId,
    /// Project title.
    pub name: String,
    /// Project-wide settings.
    pub settings: ProjectSettings,
    /// Asset pool keyed by [`AssetId`].
    pub assets: BTreeMap<AssetId, AssetRef>,
    /// Sequences with derived item start positions and durations.
    pub sequences: Vec<SequenceView>,
    /// Undo/redo availability.
    pub history: HistoryView,
}

/// Undo/redo stack summary for UI controls.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryView {
    /// Whether undo is available.
    pub can_undo: bool,
    /// Whether redo is available.
    pub can_redo: bool,
    /// Number of entries on the undo stack.
    pub undo_len: usize,
    /// Number of entries on the redo stack.
    pub redo_len: usize,
}

/// Read-only projection of a [`Sequence`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SequenceView {
    /// Unique sequence identifier.
    pub id: SequenceId,
    /// Sequence name.
    pub name: String,
    /// Sequence frame rate / timebase.
    pub timebase: Rational,
    /// Frame width in pixels.
    pub width: u32,
    /// Frame height in pixels.
    pub height: u32,
    /// Total duration across all tracks in ticks.
    pub duration: Tick,
    /// Ordered tracks in this sequence.
    pub tracks: Vec<TrackView>,
}

/// Read-only projection of a [`Track`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackView {
    /// Unique track identifier.
    pub id: TrackId,
    /// Track kind (`video`, `audio`, `caption`).
    pub kind: TrackKind,
    /// Track label.
    pub name: String,
    /// Total duration of all items on this track in ticks.
    pub duration: Tick,
    /// Track flags.
    pub flags: TrackFlags,
    /// Ordered items with derived timeline `start` ticks.
    pub items: Vec<ItemView>,
    /// Transitions between adjacent items.
    pub transitions: Vec<Transition>,
}

/// Read-only projection of a timeline [`Item`] with derived `start` position.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemView {
    /// Unique item identifier.
    pub id: ItemId,
    /// Derived timeline start position in ticks (prefix sum of prior durations).
    pub start: Tick,
    /// Item duration in ticks.
    pub duration: Tick,
    /// Underlying item variant payload.
    pub item: Item,
}

/// Result returned from `Engine::dispatch`, `Engine::undo`, and `Engine::redo`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnginePatchResult {
    /// Whether the operation changed engine state (`false` when undo/redo stack was empty).
    pub changed: bool,
    /// Canonical SHA-256 hash of the applied op batch, if `changed` is `true`.
    pub ops_hash: Option<String>,
    /// Updated [`ProjectView`] projection.
    pub view: ProjectView,
}

/// Builds a [`ProjectView`] from the current [`Engine`] and [`History`].
pub fn build_project_view(
    engine: &Engine,
    history: &History,
    revision: u64,
) -> Result<ProjectView, WasmError> {
    let project = engine.project();
    let state_hash = engine.state_hash()?.as_str().to_owned();
    let sequences = project
        .sequences
        .iter()
        .map(build_sequence_view)
        .collect::<Result<Vec<_>, _>>()?;

    Ok(ProjectView {
        revision,
        state_hash,
        schema_version: project.schema_version,
        id: project.id,
        name: project.name.clone(),
        settings: project.settings.clone(),
        assets: project.assets.clone(),
        sequences,
        history: HistoryView {
            can_undo: history.can_undo(),
            can_redo: history.can_redo(),
            undo_len: history.undo_len(),
            redo_len: history.redo_len(),
        },
    })
}

fn build_sequence_view(seq: &Sequence) -> Result<SequenceView, WasmError> {
    let mut max_duration = Tick::ZERO;
    let mut tracks = Vec::with_capacity(seq.tracks.len());

    for track in &seq.tracks {
        let track_view = build_track_view(track)?;
        if track_view.duration > max_duration {
            max_duration = track_view.duration;
        }
        tracks.push(track_view);
    }

    Ok(SequenceView {
        id: seq.id,
        name: seq.name.clone(),
        timebase: seq.timebase,
        width: seq.width,
        height: seq.height,
        duration: max_duration,
        tracks,
    })
}

fn build_track_view(track: &Track) -> Result<TrackView, WasmError> {
    let starts = track.item_starts()?;
    let mut items = Vec::with_capacity(track.items.len());

    for (item, (id, start, duration)) in track.items.iter().zip(starts) {
        items.push(ItemView {
            id,
            start,
            duration,
            item: item.clone(),
        });
    }

    let duration = track.total_duration()?;

    Ok(TrackView {
        id: track.id,
        kind: track.kind,
        name: track.name.clone(),
        duration,
        flags: track.flags,
        items,
        transitions: track.transitions.clone(),
    })
}

/// Builds an empty v1 [`Project`] with the given ID and name.
#[must_use]
pub fn empty_project(id: ProjectId, name: String) -> Project {
    Project {
        schema_version: ff_timeline::model::CURRENT_SCHEMA_VERSION,
        id,
        name,
        assets: BTreeMap::new(),
        sequences: Vec::new(),
        settings: ProjectSettings::default(),
    }
}
