//! Structural timeline diff v1 (ID-based) with large-edit aggregation.

use std::collections::BTreeMap;

use ff_timeline::id::{ItemId, SequenceId, TrackId};
use ff_timeline::model::{Item, Project, Track, TrackKind};
use ff_timeline::time::Tick;
use serde::{Deserialize, Serialize};

/// Semantic kind of a structural change between two timeline snapshots.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DiffChange {
    /// A sequence was added.
    SequenceAdded {
        /// Added sequence ID.
        sequence_id: SequenceId,
        /// Sequence name.
        name: String,
    },
    /// A sequence was removed.
    SequenceRemoved {
        /// Removed sequence ID.
        sequence_id: SequenceId,
        /// Sequence name.
        name: String,
    },
    /// A track was added to a sequence.
    TrackAdded {
        /// Parent sequence ID.
        sequence_id: SequenceId,
        /// Added track ID.
        track_id: TrackId,
        /// Track kind.
        track_kind: TrackKind,
    },
    /// A track was removed from a sequence.
    TrackRemoved {
        /// Parent sequence ID.
        sequence_id: SequenceId,
        /// Removed track ID.
        track_id: TrackId,
        /// Track kind.
        track_kind: TrackKind,
    },
    /// An item (clip or gap) was added.
    ItemAdded {
        /// Sequence ID.
        sequence_id: SequenceId,
        /// Track ID.
        track_id: TrackId,
        /// Item ID.
        item_id: ItemId,
        /// Start tick in the `after` timeline.
        start_tick: Tick,
        /// Duration in ticks.
        duration: Tick,
    },
    /// An item (clip or gap) was removed.
    ItemRemoved {
        /// Sequence ID.
        sequence_id: SequenceId,
        /// Track ID.
        track_id: TrackId,
        /// Item ID.
        item_id: ItemId,
        /// Start tick in the `before` timeline.
        start_tick: Tick,
        /// Duration in ticks.
        duration: Tick,
    },
    /// An item moved in time or across tracks.
    ItemMoved {
        /// Item ID.
        item_id: ItemId,
        /// Previous track ID.
        from_track: TrackId,
        /// New track ID.
        to_track: TrackId,
        /// Previous start tick.
        from_start: Tick,
        /// New start tick.
        to_start: Tick,
    },
    /// An item's duration or source range changed.
    ItemTrimmed {
        /// Track ID.
        track_id: TrackId,
        /// Item ID.
        item_id: ItemId,
        /// Previous duration.
        old_duration: Tick,
        /// New duration.
        new_duration: Tick,
    },
    /// An item's visual/audio/caption properties changed.
    ItemPropertyChanged {
        /// Track ID.
        track_id: TrackId,
        /// Item ID.
        item_id: ItemId,
        /// Summary of changed fields.
        fields: Vec<String>,
    },
}

/// Complete structural diff between two [`Project`] snapshots.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct TimelineDiff {
    /// Ordered list of structural changes.
    pub changes: Vec<DiffChange>,
}

impl TimelineDiff {
    /// Returns `true` if there are no structural changes.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.changes.is_empty()
    }
}

/// Aggregated diff entry when many items of the same kind change in one track.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AggregatedGroup {
    /// Category label (e.g., `"added"`, `"removed"`, `"moved"`, `"trimmed"`, `"property"`).
    pub category: String,
    /// Optional track ID when scoped to a single track.
    pub track_id: Option<TrackId>,
    /// Number of individual changes collapsed into this group.
    pub count: usize,
    /// Human-readable summary.
    pub summary: String,
}

/// Diff presentation with optional aggregation for large edits.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DiffSummary {
    /// Total raw change count.
    pub total_changes: usize,
    /// Unaggregated changes (kept when below threshold or structural).
    pub changes: Vec<DiffChange>,
    /// Aggregated groups for large edits.
    pub groups: Vec<AggregatedGroup>,
}

#[derive(Debug, Clone)]
struct LocatedItem<'a> {
    sequence_id: SequenceId,
    track_id: TrackId,
    start_tick: Tick,
    item: &'a Item,
}

fn index_items(project: &Project) -> BTreeMap<ItemId, LocatedItem<'_>> {
    let mut map = BTreeMap::new();
    for seq in &project.sequences {
        for track in &seq.tracks {
            let mut cursor = 0_i64;
            for item in &track.items {
                let dur = item.duration().0;
                map.insert(
                    item.id(),
                    LocatedItem {
                        sequence_id: seq.id,
                        track_id: track.id,
                        start_tick: Tick(cursor),
                        item,
                    },
                );
                cursor = cursor.saturating_add(dur);
            }
        }
    }
    map
}

fn index_tracks(project: &Project) -> BTreeMap<TrackId, (SequenceId, &Track)> {
    let mut map = BTreeMap::new();
    for seq in &project.sequences {
        for track in &seq.tracks {
            map.insert(track.id, (seq.id, track));
        }
    }
    map
}

fn diff_item_properties(before: &Item, after: &Item) -> Vec<String> {
    match (before, after) {
        (Item::Clip(a), Item::Clip(b)) => {
            let mut fields = Vec::new();
            if a.asset_id != b.asset_id {
                fields.push("asset".to_owned());
            }
            if a.props.transform != b.props.transform {
                fields.push("transform".to_owned());
            }
            if a.props.opacity != b.props.opacity {
                fields.push("opacity".to_owned());
            }
            if a.props.crop != b.props.crop {
                fields.push("crop".to_owned());
            }
            if a.props.gain != b.props.gain {
                fields.push("gain".to_owned());
            }
            if a.props.effects != b.props.effects {
                fields.push("effects".to_owned());
            }
            if a.props.fade_in != b.props.fade_in || a.props.fade_out != b.props.fade_out {
                fields.push("fades".to_owned());
            }
            if a.linked_to != b.linked_to {
                fields.push("linked_to".to_owned());
            }
            fields
        }
        (Item::Caption(a), Item::Caption(b)) => {
            let mut fields = Vec::new();
            if a.text != b.text {
                fields.push("caption_text".to_owned());
            }
            if a.style_ref != b.style_ref {
                fields.push("caption_style".to_owned());
            }
            fields
        }
        (Item::Gap(_), Item::Gap(_)) => Vec::new(),
        _ => vec!["item_kind".to_owned()],
    }
}

/// Computes an ID-based structural [`TimelineDiff`] between `before` and `after`.
#[must_use]
pub fn diff_projects(before: &Project, after: &Project) -> TimelineDiff {
    let mut changes = Vec::new();
    diff_sequences(before, after, &mut changes);
    diff_tracks(before, after, &mut changes);
    diff_items(before, after, &mut changes);
    TimelineDiff { changes }
}

fn diff_sequences(before: &Project, after: &Project, changes: &mut Vec<DiffChange>) {
    let before_seqs: BTreeMap<SequenceId, &str> = before
        .sequences
        .iter()
        .map(|s| (s.id, s.name.as_str()))
        .collect();
    let after_seqs: BTreeMap<SequenceId, &str> = after
        .sequences
        .iter()
        .map(|s| (s.id, s.name.as_str()))
        .collect();

    for (&seq_id, &name) in &after_seqs {
        if !before_seqs.contains_key(&seq_id) {
            changes.push(DiffChange::SequenceAdded {
                sequence_id: seq_id,
                name: name.to_owned(),
            });
        }
    }
    for (&seq_id, &name) in &before_seqs {
        if !after_seqs.contains_key(&seq_id) {
            changes.push(DiffChange::SequenceRemoved {
                sequence_id: seq_id,
                name: name.to_owned(),
            });
        }
    }
}

fn diff_tracks(before: &Project, after: &Project, changes: &mut Vec<DiffChange>) {
    let before_tracks = index_tracks(before);
    let after_tracks = index_tracks(after);

    for (&track_id, &(seq_id, track)) in &after_tracks {
        if !before_tracks.contains_key(&track_id) {
            changes.push(DiffChange::TrackAdded {
                sequence_id: seq_id,
                track_id,
                track_kind: track.kind,
            });
        }
    }
    for (&track_id, &(seq_id, track)) in &before_tracks {
        if !after_tracks.contains_key(&track_id) {
            changes.push(DiffChange::TrackRemoved {
                sequence_id: seq_id,
                track_id,
                track_kind: track.kind,
            });
        }
    }
}

fn diff_items(before: &Project, after: &Project, changes: &mut Vec<DiffChange>) {
    let before_items = index_items(before);
    let after_items = index_items(after);

    for (&item_id, after_loc) in &after_items {
        if let Some(before_loc) = before_items.get(&item_id) {
            if before_loc.track_id != after_loc.track_id
                || before_loc.start_tick != after_loc.start_tick
            {
                changes.push(DiffChange::ItemMoved {
                    item_id,
                    from_track: before_loc.track_id,
                    to_track: after_loc.track_id,
                    from_start: before_loc.start_tick,
                    to_start: after_loc.start_tick,
                });
            }

            let old_dur = before_loc.item.duration();
            let new_dur = after_loc.item.duration();
            let source_changed = match (before_loc.item, after_loc.item) {
                (Item::Clip(a), Item::Clip(b)) => a.source_range != b.source_range,
                _ => false,
            };
            if old_dur != new_dur || source_changed {
                changes.push(DiffChange::ItemTrimmed {
                    track_id: after_loc.track_id,
                    item_id,
                    old_duration: old_dur,
                    new_duration: new_dur,
                });
            }

            let changed_fields = diff_item_properties(before_loc.item, after_loc.item);
            if !changed_fields.is_empty() {
                changes.push(DiffChange::ItemPropertyChanged {
                    track_id: after_loc.track_id,
                    item_id,
                    fields: changed_fields,
                });
            }
        } else {
            changes.push(DiffChange::ItemAdded {
                sequence_id: after_loc.sequence_id,
                track_id: after_loc.track_id,
                item_id,
                start_tick: after_loc.start_tick,
                duration: after_loc.item.duration(),
            });
        }
    }

    for (&item_id, before_loc) in &before_items {
        if !after_items.contains_key(&item_id) {
            changes.push(DiffChange::ItemRemoved {
                sequence_id: before_loc.sequence_id,
                track_id: before_loc.track_id,
                item_id,
                start_tick: before_loc.start_tick,
                duration: before_loc.item.duration(),
            });
        }
    }
}

/// Aggregates repetitive per-item changes when `diff.changes.len() > threshold`.
#[must_use]
pub fn aggregate_diff(diff: &TimelineDiff, threshold: usize) -> DiffSummary {
    let total_changes = diff.changes.len();
    if total_changes <= threshold {
        return DiffSummary {
            total_changes,
            changes: diff.changes.clone(),
            groups: Vec::new(),
        };
    }

    let mut kept = Vec::new();
    let mut buckets: BTreeMap<(&'static str, Option<TrackId>), usize> = BTreeMap::new();

    for change in &diff.changes {
        match change {
            DiffChange::SequenceAdded { .. }
            | DiffChange::SequenceRemoved { .. }
            | DiffChange::TrackAdded { .. }
            | DiffChange::TrackRemoved { .. } => kept.push(change.clone()),
            DiffChange::ItemAdded { track_id, .. } => {
                *buckets.entry(("added", Some(*track_id))).or_insert(0) += 1;
            }
            DiffChange::ItemRemoved { track_id, .. } => {
                *buckets.entry(("removed", Some(*track_id))).or_insert(0) += 1;
            }
            DiffChange::ItemMoved { to_track, .. } => {
                *buckets.entry(("moved", Some(*to_track))).or_insert(0) += 1;
            }
            DiffChange::ItemTrimmed { track_id, .. } => {
                *buckets.entry(("trimmed", Some(*track_id))).or_insert(0) += 1;
            }
            DiffChange::ItemPropertyChanged { track_id, .. } => {
                *buckets.entry(("property", Some(*track_id))).or_insert(0) += 1;
            }
        }
    }

    let groups = buckets
        .into_iter()
        .map(|((category, track_id), count)| AggregatedGroup {
            category: category.to_owned(),
            track_id,
            count,
            summary: format!("{count} items {category}"),
        })
        .collect();

    DiffSummary {
        total_changes,
        changes: kept,
        groups,
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;
    use ff_timeline::engine::Engine;
    use ff_timeline::fixed::Ppm;
    use ff_timeline::id::{AssetId, ProjectId};
    use ff_timeline::model::{
        AssetKind, AssetRef, CURRENT_SCHEMA_VERSION, ProjectSettings, Sequence, SourceRange,
        TrackFlags,
    };
    use ff_timeline::ops::{InsertMode, Op, PropPath, PropTarget, PropValue};
    use ff_timeline::time::{Rational, TICKS_PER_SECOND};

    fn sample_project() -> (Project, SequenceId, TrackId, AssetId) {
        let asset_id = AssetId::from_bytes(crate::test_uuidv7_bytes(1)).unwrap();
        let track_id = TrackId::from_bytes(crate::test_uuidv7_bytes(2)).unwrap();
        let seq_id = SequenceId::from_bytes(crate::test_uuidv7_bytes(4)).unwrap();
        let mut assets = BTreeMap::new();
        assets.insert(
            asset_id,
            AssetRef {
                id: asset_id,
                kind: AssetKind::Video,
                duration: Some(Tick(TICKS_PER_SECOND * 10)),
                source_timebase: None,
                width: Some(1920),
                height: Some(1080),
                content_hash: None,
                missing: false,
            },
        );
        let project = Project {
            schema_version: CURRENT_SCHEMA_VERSION,
            id: ProjectId::from_bytes(crate::test_uuidv7_bytes(3)).unwrap(),
            name: "Diff".to_owned(),
            assets,
            sequences: vec![Sequence {
                id: seq_id,
                name: "Main".to_owned(),
                timebase: Rational::new(TICKS_PER_SECOND, 1).unwrap(),
                width: 1920,
                height: 1080,
                tracks: vec![Track {
                    id: track_id,
                    kind: TrackKind::Video,
                    name: "V1".to_owned(),
                    items: Vec::new(),
                    transitions: Vec::new(),
                    flags: TrackFlags::default(),
                }],
            }],
            settings: ProjectSettings::default(),
        };
        (project, seq_id, track_id, asset_id)
    }

    #[test]
    fn detects_added_trimmed_and_property_changes() {
        let (proj, seq_id, track_id, asset_id) = sample_project();
        let mut engine = Engine::new(proj.clone()).unwrap();
        let clip_id = ItemId::from_bytes(crate::test_uuidv7_bytes(50)).unwrap();

        engine
            .apply(vec![Op::InsertClip {
                seq_id,
                track_id,
                index: 0,
                clip_id,
                asset_id,
                source_range: SourceRange {
                    start: Tick(0),
                    end: Tick(TICKS_PER_SECOND * 3),
                },
                duration: Tick(TICKS_PER_SECOND * 3),
                mode: InsertMode::Insert,
            }])
            .unwrap();

        let diff1 = diff_projects(&proj, engine.project());
        assert_eq!(diff1.changes.len(), 1);
        assert!(matches!(diff1.changes[0], DiffChange::ItemAdded { .. }));

        let before_prop = engine.project().clone();
        engine
            .apply(vec![Op::SetProp {
                target: PropTarget::Clip {
                    seq_id,
                    track_id,
                    item_id: clip_id,
                },
                path: PropPath::Opacity,
                value: PropValue::Ppm(Ppm::from_f64_lossy(0.5).unwrap()),
            }])
            .unwrap();
        let diff2 = diff_projects(&before_prop, engine.project());
        assert!(matches!(
            &diff2.changes[0],
            DiffChange::ItemPropertyChanged { fields, .. } if fields == &vec!["opacity".to_owned()]
        ));
    }

    #[test]
    fn aggregates_large_edits_above_threshold() {
        let (proj, seq_id, track_id, asset_id) = sample_project();
        let mut engine = Engine::new(proj.clone()).unwrap();
        let ops: Vec<Op> = (0..15)
            .map(|i| Op::InsertClip {
                seq_id,
                track_id,
                index: i,
                clip_id: ItemId::from_bytes(crate::test_uuidv7_bytes(200 + i as u64)).unwrap(),
                asset_id,
                source_range: SourceRange {
                    start: Tick(0),
                    end: Tick(TICKS_PER_SECOND),
                },
                duration: Tick(TICKS_PER_SECOND),
                mode: InsertMode::Insert,
            })
            .collect();
        engine.apply(ops).unwrap();

        let diff = diff_projects(&proj, engine.project());
        let summary = aggregate_diff(&diff, 5);
        assert_eq!(summary.total_changes, 15);
        assert_eq!(summary.groups.len(), 1);
        assert_eq!(summary.groups[0].count, 15);
        assert_eq!(summary.groups[0].category, "added");
    }
}
