//! Single-operation execution and pure inverse generation.

use std::collections::BTreeMap;

use crate::error::OpError;
use crate::id::{CaptionId, EffectId, ItemId, SequenceId, TrackId};
use crate::model::{
    CaptionItem, Clip, ClipProps, Effect, Gap, Item, Project, Sequence, SourceRange, Track,
    TrackFlags, TrackKind, Transition,
};
use crate::ops::{
    EffectTarget, GainTarget, InsertMode, Op, PropPath, PropTarget, PropValue, RemoveMode,
    SequenceSettings, TransitionSpec, TrimEdge, TrimMode,
};
use crate::time::{Rational, Tick};

fn find_seq_mut(project: &mut Project, seq_id: SequenceId) -> Result<&mut Sequence, OpError> {
    project
        .sequences
        .iter_mut()
        .find(|s| s.id == seq_id)
        .ok_or_else(|| OpError::SequenceNotFound(seq_id.to_string()))
}

fn find_track_mut(seq: &mut Sequence, track_id: TrackId) -> Result<&mut Track, OpError> {
    seq.tracks
        .iter_mut()
        .find(|t| t.id == track_id)
        .ok_or_else(|| OpError::TrackNotFound(track_id.to_string()))
}

fn find_item_pos(track: &Track, item_id: ItemId) -> Result<usize, OpError> {
    track
        .items
        .iter()
        .position(|i| i.id() == item_id)
        .ok_or_else(|| OpError::ItemNotFound(item_id.to_string()))
}

fn find_clip_mut(track: &mut Track, item_id: ItemId) -> Result<&mut Clip, OpError> {
    let pos = find_item_pos(track, item_id)?;
    match track.items.get_mut(pos) {
        Some(Item::Clip(c)) => Ok(c),
        _ => Err(OpError::InvalidPropTarget(format!(
            "item {item_id} is not a clip"
        ))),
    }
}

/// Applies a single [`Op`] to `project` and returns the inverse [`Op`] sequence.
///
/// Applying the returned inverse ops in order restores `project` to its exact
/// prior state.
#[allow(clippy::too_many_lines)]
pub fn apply_op(project: &mut Project, op: &Op) -> Result<Vec<Op>, OpError> {
    match op {
        Op::AddTrack {
            seq_id,
            track_id,
            kind,
            index,
        } => apply_add_track(project, *seq_id, *track_id, *kind, *index),
        Op::RemoveTrack { seq_id, track_id } => apply_remove_track(project, *seq_id, *track_id),
        Op::InsertClip {
            seq_id,
            track_id,
            index,
            clip_id,
            asset_id,
            source_range,
            duration,
            mode,
        } => apply_insert_clip(
            project,
            *seq_id,
            *track_id,
            *index,
            *clip_id,
            *asset_id,
            *source_range,
            *duration,
            *mode,
        ),
        Op::InsertGap {
            seq_id,
            track_id,
            index,
            gap_id,
            duration,
        } => apply_insert_gap(project, *seq_id, *track_id, *index, *gap_id, *duration),
        Op::RemoveItem {
            seq_id,
            track_id,
            item_id,
            mode,
        } => apply_remove_item(project, *seq_id, *track_id, *item_id, *mode),
        Op::SplitItem {
            seq_id,
            track_id,
            item_id,
            at,
            new_id,
        } => apply_split_item(project, *seq_id, *track_id, *item_id, *at, *new_id),
        Op::MergeItems {
            seq_id,
            track_id,
            left_id,
            right_id,
        } => apply_merge_items(project, *seq_id, *track_id, *left_id, *right_id),
        Op::TrimItem {
            seq_id,
            track_id,
            item_id,
            edge,
            delta,
            mode,
        } => apply_trim_item(project, *seq_id, *track_id, *item_id, *edge, *delta, *mode),
        Op::MoveItem {
            seq_id,
            from_track,
            to_track,
            item_id,
            index,
            mode,
        } => apply_move_item(
            project,
            *seq_id,
            *from_track,
            *to_track,
            *item_id,
            *index,
            *mode,
        ),
        Op::SetProp {
            target,
            path,
            value,
        } => apply_set_prop(project, target, *path, *value),
        Op::AddEffect {
            target,
            effect_id,
            kind,
            params,
        } => apply_add_effect(project, target, *effect_id, kind.clone(), params.clone()),
        Op::RemoveEffect { target, effect_id } => apply_remove_effect(project, target, *effect_id),
        Op::SetTransition {
            seq_id,
            track_id,
            between,
            transition,
        } => apply_set_transition(project, *seq_id, *track_id, *between, transition.clone()),
        Op::AddCaption {
            seq_id,
            track_id,
            index,
            item_id,
            caption_id,
            duration,
            text,
            style_ref,
        } => apply_add_caption(
            project,
            *seq_id,
            *track_id,
            *index,
            *item_id,
            *caption_id,
            *duration,
            text.clone(),
            style_ref.clone(),
        ),
        Op::EditCaption {
            seq_id,
            track_id,
            caption_id,
            duration,
            text,
            style_ref,
        } => apply_edit_caption(
            project,
            *seq_id,
            *track_id,
            *caption_id,
            *duration,
            text.clone(),
            style_ref.clone(),
        ),
        Op::RemoveCaption {
            seq_id,
            track_id,
            caption_id,
        } => apply_remove_caption(project, *seq_id, *track_id, *caption_id),
        Op::SetGain { target, gain } => apply_set_gain(project, target, *gain),
        Op::CreateSequence { seq_id, settings } => {
            apply_create_sequence(project, *seq_id, settings.clone())
        }
        Op::DeleteSequence { seq_id } => apply_delete_sequence(project, *seq_id),
        Op::SetSequenceSettings {
            seq_id,
            width,
            height,
            timebase,
        } => apply_set_sequence_settings(project, *seq_id, *width, *height, *timebase),
    }
}

fn apply_add_track(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    kind: TrackKind,
    index: usize,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    if seq.tracks.iter().any(|t| t.id == track_id) {
        return Err(OpError::TrackAlreadyExists(track_id.to_string()));
    }
    if index > seq.tracks.len() {
        return Err(OpError::IndexOutOfBounds {
            index,
            len: seq.tracks.len(),
        });
    }
    seq.tracks.insert(
        index,
        Track {
            id: track_id,
            kind,
            name: String::new(),
            items: Vec::new(),
            transitions: Vec::new(),
            flags: TrackFlags::default(),
        },
    );
    Ok(vec![Op::RemoveTrack { seq_id, track_id }])
}

fn apply_remove_track(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let index = seq
        .tracks
        .iter()
        .position(|t| t.id == track_id)
        .ok_or_else(|| OpError::TrackNotFound(track_id.to_string()))?;
    let removed = seq.tracks.remove(index);

    let mut inverse = vec![Op::AddTrack {
        seq_id,
        track_id: removed.id,
        kind: removed.kind,
        index,
    }];

    for (i, item) in removed.items.into_iter().enumerate() {
        push_reinsert_ops(seq_id, removed.id, i, item, &mut inverse);
    }
    Ok(inverse)
}

#[allow(clippy::too_many_arguments)]
fn apply_insert_clip(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    index: usize,
    clip_id: ItemId,
    asset_id: crate::id::AssetId,
    source_range: SourceRange,
    duration: Tick,
    mode: InsertMode,
) -> Result<Vec<Op>, OpError> {
    if duration <= Tick::ZERO {
        return Err(OpError::InvalidDuration(format!(
            "clip duration must be positive, got {}",
            duration.0
        )));
    }
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    if track.items.iter().any(|i| i.id() == clip_id) {
        return Err(OpError::ItemAlreadyExists(clip_id.to_string()));
    }
    if index > track.items.len() {
        return Err(OpError::IndexOutOfBounds {
            index,
            len: track.items.len(),
        });
    }
    let clip = Item::Clip(Clip {
        id: clip_id,
        asset_id,
        source_range,
        duration,
        linked_to: None,
        props: ClipProps::default(),
    });
    match mode {
        InsertMode::Insert => {
            track.items.insert(index, clip);
            Ok(vec![Op::RemoveItem {
                seq_id,
                track_id,
                item_id: clip_id,
                mode: RemoveMode::Ripple,
            }])
        }
        InsertMode::Overwrite => {
            if index < track.items.len() {
                let displaced = track.items.remove(index);
                track.items.insert(index, clip);
                let mut inv = vec![Op::RemoveItem {
                    seq_id,
                    track_id,
                    item_id: clip_id,
                    mode: RemoveMode::Ripple,
                }];
                push_reinsert_ops(seq_id, track_id, index, displaced, &mut inv);
                Ok(inv)
            } else {
                track.items.insert(index, clip);
                Ok(vec![Op::RemoveItem {
                    seq_id,
                    track_id,
                    item_id: clip_id,
                    mode: RemoveMode::Ripple,
                }])
            }
        }
    }
}

fn push_reinsert_ops(
    seq_id: SequenceId,
    track_id: TrackId,
    index: usize,
    item: Item,
    out: &mut Vec<Op>,
) {
    match item {
        Item::Clip(c) => {
            let clip_id = c.id;
            let props = c.props;
            out.push(Op::InsertClip {
                seq_id,
                track_id,
                index,
                clip_id,
                asset_id: c.asset_id,
                source_range: c.source_range,
                duration: c.duration,
                mode: InsertMode::Insert,
            });
            let defaults = ClipProps::default();
            if props.opacity != defaults.opacity {
                out.push(Op::SetProp {
                    target: PropTarget::Clip {
                        seq_id,
                        track_id,
                        item_id: clip_id,
                    },
                    path: PropPath::Opacity,
                    value: PropValue::Ppm(props.opacity),
                });
            }
            if props.gain != defaults.gain {
                out.push(Op::SetGain {
                    target: GainTarget::Clip {
                        seq_id,
                        track_id,
                        item_id: clip_id,
                    },
                    gain: props.gain,
                });
            }
            for eff in props.effects {
                out.push(Op::AddEffect {
                    target: EffectTarget::Clip {
                        seq_id,
                        track_id,
                        item_id: clip_id,
                    },
                    effect_id: eff.id,
                    kind: eff.kind,
                    params: eff.params,
                });
            }
        }
        Item::Gap(g) => out.push(Op::InsertGap {
            seq_id,
            track_id,
            index,
            gap_id: g.id,
            duration: g.duration,
        }),
        Item::Caption(c) => out.push(Op::AddCaption {
            seq_id,
            track_id,
            index,
            item_id: c.id,
            caption_id: c.caption_id,
            duration: c.duration,
            text: c.text,
            style_ref: c.style_ref,
        }),
    }
}

fn apply_insert_gap(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    index: usize,
    gap_id: ItemId,
    duration: Tick,
) -> Result<Vec<Op>, OpError> {
    if duration <= Tick::ZERO {
        return Err(OpError::InvalidDuration(format!(
            "gap duration must be positive, got {}",
            duration.0
        )));
    }
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    if track.items.iter().any(|i| i.id() == gap_id) {
        return Err(OpError::ItemAlreadyExists(gap_id.to_string()));
    }
    if index > track.items.len() {
        return Err(OpError::IndexOutOfBounds {
            index,
            len: track.items.len(),
        });
    }
    track.items.insert(
        index,
        Item::Gap(Gap {
            id: gap_id,
            duration,
        }),
    );
    Ok(vec![Op::RemoveItem {
        seq_id,
        track_id,
        item_id: gap_id,
        mode: RemoveMode::Ripple,
    }])
}

fn apply_remove_item(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    item_id: ItemId,
    mode: RemoveMode,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let index = find_item_pos(track, item_id)?;
    let removed = track.items.remove(index);
    match mode {
        RemoveMode::Ripple => {
            let mut inv = Vec::new();
            push_reinsert_ops(seq_id, track_id, index, removed, &mut inv);
            Ok(inv)
        }
        RemoveMode::Lift => {
            let dur = removed.duration();
            let gap_id = item_id;
            track.items.insert(
                index,
                Item::Gap(Gap {
                    id: gap_id,
                    duration: dur,
                }),
            );
            let mut inv = vec![Op::RemoveItem {
                seq_id,
                track_id,
                item_id: gap_id,
                mode: RemoveMode::Ripple,
            }];
            push_reinsert_ops(seq_id, track_id, index, removed, &mut inv);
            Ok(inv)
        }
    }
}

fn apply_split_item(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    item_id: ItemId,
    at: Tick,
    new_id: ItemId,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    if track.items.iter().any(|i| i.id() == new_id) {
        return Err(OpError::ItemAlreadyExists(new_id.to_string()));
    }
    let pos = find_item_pos(track, item_id)?;
    let dur = track.items[pos].duration();
    if at <= Tick::ZERO || at >= dur {
        return Err(OpError::InvalidSplitPoint(format!(
            "split at {} outside (0, {})",
            at.0, dur.0
        )));
    }
    let right_dur = dur
        .checked_sub(at)
        .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
    let right = match &mut track.items[pos] {
        Item::Clip(c) => {
            c.duration = at;
            let orig_end = c.source_range.end;
            let split_src = c
                .source_range
                .start
                .checked_add(at)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            c.source_range.end = split_src;
            Item::Clip(Clip {
                id: new_id,
                asset_id: c.asset_id,
                source_range: SourceRange {
                    start: split_src,
                    end: orig_end,
                },
                duration: right_dur,
                linked_to: None,
                props: c.props.clone(),
            })
        }
        Item::Gap(g) => {
            g.duration = at;
            Item::Gap(Gap {
                id: new_id,
                duration: right_dur,
            })
        }
        Item::Caption(cap) => {
            cap.duration = at;
            Item::Caption(CaptionItem {
                id: new_id,
                caption_id: cap.caption_id,
                duration: right_dur,
                text: cap.text.clone(),
                style_ref: cap.style_ref.clone(),
            })
        }
    };
    track.items.insert(pos + 1, right);
    Ok(vec![Op::MergeItems {
        seq_id,
        track_id,
        left_id: item_id,
        right_id: new_id,
    }])
}

fn apply_merge_items(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    left_id: ItemId,
    right_id: ItemId,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let left_pos = find_item_pos(track, left_id)?;
    let right_pos = find_item_pos(track, right_id)?;
    if left_pos + 1 != right_pos {
        return Err(OpError::CannotMerge("items are not adjacent".into()));
    }
    let split_at = track.items[left_pos].duration();
    let right = track.items.remove(right_pos);
    match (&mut track.items[left_pos], right) {
        (Item::Clip(l), Item::Clip(r)) => {
            if l.asset_id != r.asset_id || l.source_range.end != r.source_range.start {
                track.items.insert(right_pos, Item::Clip(r));
                return Err(OpError::CannotMerge(
                    "clips are not contiguous in the same source".into(),
                ));
            }
            l.duration = l
                .duration
                .checked_add(r.duration)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            l.source_range.end = r.source_range.end;
        }
        (Item::Gap(l), Item::Gap(r)) => {
            l.duration = l
                .duration
                .checked_add(r.duration)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
        }
        (_, r) => {
            track.items.insert(right_pos, r);
            return Err(OpError::CannotMerge(
                "cannot merge incompatible items".into(),
            ));
        }
    }
    Ok(vec![Op::SplitItem {
        seq_id,
        track_id,
        item_id: left_id,
        at: split_at,
        new_id: right_id,
    }])
}

#[allow(clippy::too_many_lines)]
fn apply_trim_item(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    item_id: ItemId,
    edge: TrimEdge,
    delta: Tick,
    mode: TrimMode,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let pos = find_item_pos(track, item_id)?;
    match mode {
        TrimMode::Ripple => {
            let new_dur = match edge {
                TrimEdge::Start => track.items[pos].duration().checked_sub(delta),
                TrimEdge::End => track.items[pos].duration().checked_add(delta),
            }
            .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            if new_dur <= Tick::ZERO {
                return Err(OpError::InvalidDuration(
                    "trimmed duration must be positive".into(),
                ));
            }
            match &mut track.items[pos] {
                Item::Clip(c) => {
                    match edge {
                        TrimEdge::Start => {
                            let new_start = c
                                .source_range
                                .start
                                .checked_add(delta)
                                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
                            if new_start < Tick::ZERO || new_start >= c.source_range.end {
                                return Err(OpError::SourceOutOfBounds(
                                    "trim start out of source bounds".into(),
                                ));
                            }
                            c.source_range.start = new_start;
                        }
                        TrimEdge::End => {
                            let new_end = c
                                .source_range
                                .end
                                .checked_add(delta)
                                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
                            if new_end <= c.source_range.start {
                                return Err(OpError::SourceOutOfBounds(
                                    "trim end out of source bounds".into(),
                                ));
                            }
                            c.source_range.end = new_end;
                        }
                    }
                    c.duration = new_dur;
                }
                Item::Gap(g) => g.duration = new_dur,
                Item::Caption(cap) => cap.duration = new_dur,
            }
        }
        TrimMode::Slip => {
            let clip = find_clip_mut(track, item_id)?;
            let new_start = clip
                .source_range
                .start
                .checked_add(delta)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            let new_end = clip
                .source_range
                .end
                .checked_add(delta)
                .map_err(|e| OpError::ArithmeticOverflow(e.to_string()))?;
            if new_start < Tick::ZERO {
                return Err(OpError::SourceOutOfBounds("slip before source 0".into()));
            }
            clip.source_range.start = new_start;
            clip.source_range.end = new_end;
        }
        TrimMode::Roll => {
            let adj_pos = match edge {
                TrimEdge::Start => pos.checked_sub(1),
                TrimEdge::End => (pos + 1 < track.items.len()).then_some(pos + 1),
            }
            .ok_or(OpError::IndexOutOfBounds {
                index: pos,
                len: track.items.len(),
            })?;
            let adj_id = track.items[adj_pos].id();
            let adj_edge = match edge {
                TrimEdge::Start => TrimEdge::End,
                TrimEdge::End => TrimEdge::Start,
            };
            apply_trim_item(
                project,
                seq_id,
                track_id,
                item_id,
                edge,
                delta,
                TrimMode::Ripple,
            )?;
            apply_trim_item(
                project,
                seq_id,
                track_id,
                adj_id,
                adj_edge,
                delta,
                TrimMode::Ripple,
            )?;
        }
    }
    let neg_delta = Tick(
        delta
            .0
            .checked_neg()
            .ok_or_else(|| OpError::ArithmeticOverflow("negate delta".into()))?,
    );
    Ok(vec![Op::TrimItem {
        seq_id,
        track_id,
        item_id,
        edge,
        delta: neg_delta,
        mode,
    }])
}

fn apply_move_item(
    project: &mut Project,
    seq_id: SequenceId,
    from_track: TrackId,
    to_track: TrackId,
    item_id: ItemId,
    index: usize,
    _mode: InsertMode,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let from_idx = seq
        .tracks
        .iter()
        .position(|t| t.id == from_track)
        .ok_or_else(|| OpError::TrackNotFound(from_track.to_string()))?;
    let to_idx = seq
        .tracks
        .iter()
        .position(|t| t.id == to_track)
        .ok_or_else(|| OpError::TrackNotFound(to_track.to_string()))?;
    if seq.tracks[from_idx].kind != seq.tracks[to_idx].kind {
        return Err(OpError::TrackKindMismatch(format!(
            "cannot move from {:?} to {:?}",
            seq.tracks[from_idx].kind, seq.tracks[to_idx].kind
        )));
    }
    let orig_pos = find_item_pos(&seq.tracks[from_idx], item_id)?;
    let item = seq.tracks[from_idx].items.remove(orig_pos);
    let target_len = seq.tracks[to_idx].items.len();
    if index > target_len {
        seq.tracks[from_idx].items.insert(orig_pos, item);
        return Err(OpError::IndexOutOfBounds {
            index,
            len: target_len,
        });
    }
    seq.tracks[to_idx].items.insert(index, item);
    Ok(vec![Op::MoveItem {
        seq_id,
        from_track: to_track,
        to_track: from_track,
        item_id,
        index: orig_pos,
        mode: InsertMode::Insert,
    }])
}

fn apply_set_prop(
    project: &mut Project,
    target: &PropTarget,
    path: PropPath,
    value: PropValue,
) -> Result<Vec<Op>, OpError> {
    let old = match (target, path, value) {
        (
            PropTarget::Clip {
                seq_id,
                track_id,
                item_id,
            },
            path,
            PropValue::Ppm(v),
        ) => {
            let seq = find_seq_mut(project, *seq_id)?;
            let track = find_track_mut(seq, *track_id)?;
            let clip = find_clip_mut(track, *item_id)?;
            let prev = match path {
                PropPath::Opacity => std::mem::replace(&mut clip.props.opacity, v),
                PropPath::TransformX => std::mem::replace(&mut clip.props.transform.x, v),
                PropPath::TransformY => std::mem::replace(&mut clip.props.transform.y, v),
                PropPath::TransformScaleX => {
                    std::mem::replace(&mut clip.props.transform.scale_x, v)
                }
                PropPath::TransformScaleY => {
                    std::mem::replace(&mut clip.props.transform.scale_y, v)
                }
                PropPath::TransformRotationDeg => crate::fixed::Ppm(std::mem::replace(
                    &mut clip.props.transform.rotation_micro_deg,
                    v.0,
                )),
                PropPath::CropTop => std::mem::replace(&mut clip.props.crop.top, v),
                PropPath::CropRight => std::mem::replace(&mut clip.props.crop.right, v),
                PropPath::CropBottom => std::mem::replace(&mut clip.props.crop.bottom, v),
                PropPath::CropLeft => std::mem::replace(&mut clip.props.crop.left, v),
                _ => {
                    return Err(OpError::InvalidPropTarget(
                        "track flag path on clip target".into(),
                    ));
                }
            };
            PropValue::Ppm(prev)
        }
        (PropTarget::Track { seq_id, track_id }, path, PropValue::Bool(b)) => {
            let seq = find_seq_mut(project, *seq_id)?;
            let track = find_track_mut(seq, *track_id)?;
            let prev = match path {
                PropPath::TrackMuted => std::mem::replace(&mut track.flags.muted, b),
                PropPath::TrackSolo => std::mem::replace(&mut track.flags.solo, b),
                PropPath::TrackLocked => std::mem::replace(&mut track.flags.locked, b),
                _ => {
                    return Err(OpError::InvalidPropTarget(
                        "clip prop path on track target".into(),
                    ));
                }
            };
            PropValue::Bool(prev)
        }
        _ => {
            return Err(OpError::InvalidPropValue(
                "mismatched target/path/value".into(),
            ));
        }
    };
    Ok(vec![Op::SetProp {
        target: target.clone(),
        path,
        value: old,
    }])
}

fn apply_add_effect(
    project: &mut Project,
    target: &EffectTarget,
    effect_id: EffectId,
    kind: String,
    params: BTreeMap<String, i64>,
) -> Result<Vec<Op>, OpError> {
    let EffectTarget::Clip {
        seq_id,
        track_id,
        item_id,
    } = target;
    let seq = find_seq_mut(project, *seq_id)?;
    let track = find_track_mut(seq, *track_id)?;
    let clip = find_clip_mut(track, *item_id)?;
    if clip.props.effects.iter().any(|e| e.id == effect_id) {
        return Err(OpError::EffectAlreadyExists(effect_id.to_string()));
    }
    clip.props.effects.push(Effect {
        id: effect_id,
        kind,
        enabled: true,
        params,
    });
    Ok(vec![Op::RemoveEffect {
        target: target.clone(),
        effect_id,
    }])
}

fn apply_remove_effect(
    project: &mut Project,
    target: &EffectTarget,
    effect_id: EffectId,
) -> Result<Vec<Op>, OpError> {
    let EffectTarget::Clip {
        seq_id,
        track_id,
        item_id,
    } = target;
    let seq = find_seq_mut(project, *seq_id)?;
    let track = find_track_mut(seq, *track_id)?;
    let clip = find_clip_mut(track, *item_id)?;
    let pos = clip
        .props
        .effects
        .iter()
        .position(|e| e.id == effect_id)
        .ok_or_else(|| OpError::EffectNotFound(effect_id.to_string()))?;
    let removed = clip.props.effects.remove(pos);
    Ok(vec![Op::AddEffect {
        target: target.clone(),
        effect_id: removed.id,
        kind: removed.kind,
        params: removed.params,
    }])
}

fn apply_set_transition(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    between: [ItemId; 2],
    transition: Option<TransitionSpec>,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let left_pos = find_item_pos(track, between[0])?;
    let right_pos = find_item_pos(track, between[1])?;
    if left_pos + 1 != right_pos {
        return Err(OpError::TransitionNotAdjacent(format!(
            "{} and {} are not adjacent",
            between[0], between[1]
        )));
    }
    let existing_pos = track
        .transitions
        .iter()
        .position(|t| t.left_item_id == between[0] && t.right_item_id == between[1]);
    let prev = existing_pos.map(|p| {
        let t = track.transitions.remove(p);
        TransitionSpec {
            transition_id: t.id,
            kind: t.kind,
            duration: t.duration,
        }
    });
    if let Some(spec) = transition {
        track.transitions.push(Transition {
            id: spec.transition_id,
            left_item_id: between[0],
            right_item_id: between[1],
            kind: spec.kind,
            duration: spec.duration,
        });
    }
    Ok(vec![Op::SetTransition {
        seq_id,
        track_id,
        between,
        transition: prev,
    }])
}

#[allow(clippy::too_many_arguments)]
fn apply_add_caption(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    index: usize,
    item_id: ItemId,
    caption_id: CaptionId,
    duration: Tick,
    text: String,
    style_ref: String,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    if track
        .items
        .iter()
        .any(|i| matches!(i, Item::Caption(c) if c.caption_id == caption_id) || i.id() == item_id)
    {
        return Err(OpError::CaptionAlreadyExists(caption_id.to_string()));
    }
    if index > track.items.len() {
        return Err(OpError::IndexOutOfBounds {
            index,
            len: track.items.len(),
        });
    }
    track.items.insert(
        index,
        Item::Caption(CaptionItem {
            id: item_id,
            caption_id,
            duration,
            text,
            style_ref,
        }),
    );
    Ok(vec![Op::RemoveCaption {
        seq_id,
        track_id,
        caption_id,
    }])
}

fn apply_edit_caption(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    caption_id: CaptionId,
    duration: Tick,
    text: String,
    style_ref: String,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let cap = track
        .items
        .iter_mut()
        .find_map(|i| match i {
            Item::Caption(c) if c.caption_id == caption_id => Some(c),
            _ => None,
        })
        .ok_or_else(|| OpError::CaptionNotFound(caption_id.to_string()))?;
    let prev_dur = std::mem::replace(&mut cap.duration, duration);
    let prev_text = std::mem::replace(&mut cap.text, text);
    let prev_style = std::mem::replace(&mut cap.style_ref, style_ref);
    Ok(vec![Op::EditCaption {
        seq_id,
        track_id,
        caption_id,
        duration: prev_dur,
        text: prev_text,
        style_ref: prev_style,
    }])
}

fn apply_remove_caption(
    project: &mut Project,
    seq_id: SequenceId,
    track_id: TrackId,
    caption_id: CaptionId,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let track = find_track_mut(seq, track_id)?;
    let pos = track
        .items
        .iter()
        .position(|i| matches!(i, Item::Caption(c) if c.caption_id == caption_id))
        .ok_or_else(|| OpError::CaptionNotFound(caption_id.to_string()))?;
    let Item::Caption(removed) = track.items.remove(pos) else {
        return Err(OpError::CaptionNotFound(caption_id.to_string()));
    };
    Ok(vec![Op::AddCaption {
        seq_id,
        track_id,
        index: pos,
        item_id: removed.id,
        caption_id: removed.caption_id,
        duration: removed.duration,
        text: removed.text,
        style_ref: removed.style_ref,
    }])
}

fn apply_set_gain(
    project: &mut Project,
    target: &GainTarget,
    gain: crate::fixed::MilliDb,
) -> Result<Vec<Op>, OpError> {
    let GainTarget::Clip {
        seq_id,
        track_id,
        item_id,
    } = target;
    let seq = find_seq_mut(project, *seq_id)?;
    let track = find_track_mut(seq, *track_id)?;
    let clip = find_clip_mut(track, *item_id)?;
    let prev = std::mem::replace(&mut clip.props.gain, gain);
    Ok(vec![Op::SetGain {
        target: target.clone(),
        gain: prev,
    }])
}

fn apply_create_sequence(
    project: &mut Project,
    seq_id: SequenceId,
    settings: SequenceSettings,
) -> Result<Vec<Op>, OpError> {
    if project.sequences.iter().any(|s| s.id == seq_id) {
        return Err(OpError::SequenceAlreadyExists(seq_id.to_string()));
    }
    project.sequences.push(Sequence {
        id: seq_id,
        name: settings.name,
        width: settings.width,
        height: settings.height,
        timebase: settings.timebase,
        tracks: Vec::new(),
    });
    Ok(vec![Op::DeleteSequence { seq_id }])
}

fn apply_delete_sequence(project: &mut Project, seq_id: SequenceId) -> Result<Vec<Op>, OpError> {
    let pos = project
        .sequences
        .iter()
        .position(|s| s.id == seq_id)
        .ok_or_else(|| OpError::SequenceNotFound(seq_id.to_string()))?;
    let removed = project.sequences.remove(pos);
    let mut inv = vec![Op::CreateSequence {
        seq_id,
        settings: SequenceSettings {
            name: removed.name,
            width: removed.width,
            height: removed.height,
            timebase: removed.timebase,
        },
    }];
    for (idx, track) in removed.tracks.into_iter().enumerate() {
        let track_id = track.id;
        inv.push(Op::AddTrack {
            seq_id,
            track_id,
            kind: track.kind,
            index: idx,
        });
        for (i, item) in track.items.into_iter().enumerate() {
            push_reinsert_ops(seq_id, track_id, i, item, &mut inv);
        }
    }
    Ok(inv)
}

fn apply_set_sequence_settings(
    project: &mut Project,
    seq_id: SequenceId,
    width: u32,
    height: u32,
    timebase: Rational,
) -> Result<Vec<Op>, OpError> {
    let seq = find_seq_mut(project, seq_id)?;
    let prev_w = std::mem::replace(&mut seq.width, width);
    let prev_h = std::mem::replace(&mut seq.height, height);
    let prev_tb = std::mem::replace(&mut seq.timebase, timebase);
    Ok(vec![Op::SetSequenceSettings {
        seq_id,
        width: prev_w,
        height: prev_h,
        timebase: prev_tb,
    }])
}
