"""Reading Live objects into document props, and writing props back to Live.

Prop names are shared with the C++ side (docs/DESIGN.md). Personal state is never read here:
solo, arm, monitoring, input routing, loop region, metronome, selection and view."""

PLUGIN_CLASSES = ("PluginDevice", "AuPluginDevice", "Vst3PluginDevice", "VstPluginDevice")
NOTE_FIELDS = (("p", "pitch"), ("t", "start_time"), ("d", "duration"), ("v", "velocity"), ("m", "mute"),
               ("pr", "probability"), ("vd", "velocity_deviation"), ("rv", "release_velocity"))


def num(value):
    """Floats rounded so Live's own float noise doesn't look like an edit."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return round(value, 6)
    return value


def same(a, b):
    if isinstance(a, bool) or isinstance(b, bool):
        return a == b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        return abs(float(a) - float(b)) <= 1e-5 * max(1.0, abs(float(a)))
    return a == b


def safe(getter, default=None):
    try:
        return getter()
    except Exception:
        return default


def has(obj, name):
    """hasattr for Live objects. Live answers some questions with an error instead of a value
    (asking the Main, a group or a return track for its arrangement clips raises RuntimeError),
    and Python's hasattr only swallows AttributeError, so it would raise too."""
    try:
        getattr(obj, name)
        return True
    except Exception:
        return False


# Track kinds Live gives no arrangement clips (it raises if you ask).
NO_ARRANGEMENT = ("master", "return", "group")


# ---------------------------------------------------------------- song

def read_song(song):
    return {
        "tempo": num(song.tempo),
        "sig_n": song.signature_numerator,
        "sig_d": song.signature_denominator,
        "swing": num(safe(lambda: song.swing_amount, 0.0)),
    }


def write_song(song, props):
    for key, value in props.items():
        if value is None:
            continue
        if key == "tempo":
            song.tempo = float(value)
        elif key == "sig_n":
            song.signature_numerator = int(value)
        elif key == "sig_d":
            song.signature_denominator = int(value)
        elif key == "swing":
            song.swing_amount = float(value)


# ---------------------------------------------------------------- tracks

def track_kind(track, song=None):
    if song is not None:
        if track == song.master_track:
            return "master"
        if any(track == r for r in song.return_tracks):
            return "return"
    if safe(lambda: track.is_foldable, False):
        return "group"
    if safe(lambda: track.has_midi_input, False):
        return "midi"
    return "audio"


def read_track(track, kind):
    props = {"kind": kind, "name": track.name, "color": safe(lambda: track.color, 0)}
    mixer = track.mixer_device
    if kind != "master":
        props["mute"] = bool(safe(lambda: track.mute, False))
    props["vol"] = num(mixer.volume.value)
    props["pan"] = num(mixer.panning.value)
    for i, send in enumerate(safe(lambda: list(mixer.sends), [])):
        props["send%d" % i] = num(send.value)
    return props


def write_track(track, props):
    mixer = track.mixer_device
    for key, value in props.items():
        if value is None:
            continue
        if key == "name":
            track.name = value
        elif key == "color":
            track.color = int(value)
        elif key == "mute":
            track.mute = bool(value)
        elif key == "vol":
            mixer.volume.value = float(value)
        elif key == "pan":
            mixer.panning.value = float(value)
        elif key.startswith("send"):
            sends = list(mixer.sends)
            index = int(key[4:])
            if index < len(sends):
                sends[index].value = float(value)


# ---------------------------------------------------------------- devices

def is_plugin(device):
    return safe(lambda: device.class_name, "") in PLUGIN_CLASSES


def read_device(device):
    props = {"cls": device.class_name, "name": device.name}
    display = safe(lambda: device.class_display_name, None)
    if display:
        props["disp"] = display
    if is_plugin(device):
        props["plugin"] = device.name
        # Plugins that list their presets inside Live (many AU/VST2 ones) switch them live.
        presets = safe(lambda: list(device.presets), [])
        if presets:
            index = safe(lambda: int(device.selected_preset_index), -1)
            if 0 <= index < len(presets):
                props["preset"] = index
    for i, p in enumerate(device.parameters):
        props["p%d" % i] = num(p.value)
    return props


def write_device(device, props):
    params = list(device.parameters)
    for key, value in props.items():
        if value is None:
            continue
        if key == "name":
            if device.name != value:
                device.name = value
        elif key == "preset":
            presets = safe(lambda: list(device.presets), [])
            if 0 <= int(value) < len(presets) and safe(lambda: int(device.selected_preset_index), -1) != int(value):
                device.selected_preset_index = int(value)
        elif key.startswith("p") and key[1:].isdigit():
            index = int(key[1:])
            if index < len(params):
                p = params[index]
                v = max(p.min, min(p.max, float(value)))
                if not same(p.value, v):
                    p.value = v


# ---------------------------------------------------------------- clips

CLIP_SETTERS = (("name", "name"), ("color", "color"), ("muted", "muted"), ("loop", "looping"),
                ("warp", "warping"), ("wmode", "warp_mode"), ("gain", "gain"), ("pc", "pitch_coarse"),
                ("pf", "pitch_fine"))


def read_clip(clip, where):
    props = {
        "where": where,
        "midi": bool(clip.is_midi_clip),
        "name": clip.name,
        "color": safe(lambda: clip.color, 0),
        "muted": bool(safe(lambda: clip.muted, False)),
        "loop": bool(safe(lambda: clip.looping, False)),
        "ls": num(clip.loop_start),
        "le": num(clip.loop_end),
        "sm": num(clip.start_marker),
        "em": num(clip.end_marker),
    }
    if where == "a":
        props["start"] = num(clip.start_time)
        props["len"] = num(clip.end_time - clip.start_time)
    else:
        props["len"] = num(clip.length)
    if not clip.is_midi_clip:
        props["path"] = safe(lambda: clip.file_path, None)
        props["warp"] = bool(safe(lambda: clip.warping, True))
        props["wmode"] = safe(lambda: clip.warp_mode, 0)
        props["gain"] = num(safe(lambda: clip.gain, 0.0))
        props["pc"] = safe(lambda: clip.pitch_coarse, 0)
        props["pf"] = num(safe(lambda: clip.pitch_fine, 0.0))
        markers = read_warp_markers(clip)
        if markers:
            props["wm"] = markers
    return props


# Warp markers: [[beat_time, sample_time (seconds in the file)], ...]. A clip Live builds from a
# file gets its own guessed markers (Live estimates the tempo), so when Tutti has to rebuild a
# clip (a preview swapped for the full file, a clip moved) or create one someone else recorded,
# it puts the real markers back. Without this the audio played at odd tempos.
MAX_WARP_MARKERS = 512


def read_warp_markers(clip):
    markers = safe(lambda: list(clip.warp_markers), [])
    out = []
    for m in markers[:MAX_WARP_MARKERS]:
        beat = safe(lambda: m.beat_time, None)
        sample = safe(lambda: m.sample_time, None)
        if beat is not None and sample is not None:
            out.append([num(beat), num(sample)])
    return out


def _new_warp_marker(Live, beat, sample):
    cls = getattr(getattr(Live, "Clip", None), "WarpMarker", None)
    if cls is not None:
        for make in (lambda: cls(sample_time=sample, beat_time=beat), lambda: cls(sample, beat)):
            try:
                return make()
            except Exception:
                pass
    return {"beat_time": beat, "sample_time": sample}


def write_warp_markers(clip, wanted, Live=None):
    """Makes the clip's warp markers exactly `wanted`. Returns False if Live wouldn't."""
    if not wanted or not has(clip, "warp_markers") or not has(clip, "add_warp_marker"):
        return True
    wanted = [(float(b), float(s)) for b, s in wanted]

    def matches(a, b):
        # Live rounds what it stores a little, so compare loosely (a millisecond / beat).
        return abs(a[0] - b[0]) < 1e-3 and abs(a[1] - b[1]) < 1e-3

    current = [tuple(m) for m in read_warp_markers(clip)]
    if len(current) == len(wanted) and all(matches(a, b) for a, b in zip(current, wanted)):
        return True
    failed = []
    for m in wanted:                       # add the real ones first (Live keeps at least one)
        if not any(matches(m, c) for c in current):
            try:
                clip.add_warp_marker(_new_warp_marker(Live, m[0], m[1]))
            except Exception:
                failed.append(m)
    for c in current:                      # then drop Live's guesses
        if not any(matches(c, m) for m in wanted):
            try:
                clip.remove_warp_marker(c[0])
            except Exception:
                pass
    for m in failed:                       # one that clashed with a guess at the same beat
        try:
            clip.add_warp_marker(_new_warp_marker(Live, m[0], m[1]))
        except Exception:
            pass
    now = [tuple(m) for m in read_warp_markers(clip)]
    # Good enough when every real marker is there: Live may keep one of its own past the end of
    # the clip, which doesn't change how it plays.
    last = wanted[-1][0]
    extra = [c for c in now if not any(matches(c, m) for m in wanted) and c[0] <= last + 1e-3]
    missing = [m for m in wanted if not any(matches(m, c) for c in now)]
    write_warp_markers.last_problem = (None if not (missing or extra) else
                                       "%d of %d markers missing, %d extra, %d adds refused (Live has %r, wanted %r)"
                                       % (len(missing), len(wanted), len(extra), len(failed), now[:6], wanted[:6]))
    return not missing and not extra


write_warp_markers.last_problem = None


def write_clip(clip, props, Live=None):
    """Sets everything except position/length/file (those need the clip recreated)."""
    for key, attr in CLIP_SETTERS:
        if key in props and props[key] is not None:
            value = props[key]
            if not same(safe(lambda: getattr(clip, attr)), value):
                setattr(clip, attr, value)
    if props.get("wm") and not safe(lambda: clip.is_midi_clip, True):
        write_warp_markers(clip, props["wm"], Live)
    _write_markers(clip, props)


def _write_markers(clip, props):
    # Live refuses a start at or after the end, so order the writes so each one is valid:
    # moving later, the end goes first; otherwise the start does.
    for start_key, end_key, start_attr, end_attr in (("ls", "le", "loop_start", "loop_end"),
                                                      ("sm", "em", "start_marker", "end_marker")):
        start = props.get(start_key)
        end = props.get(end_key)
        if start is None and end is None:
            continue
        current_start = getattr(clip, start_attr)
        current_end = getattr(clip, end_attr)
        target_start = float(start) if start is not None else current_start
        target_end = float(end) if end is not None else current_end
        if same(current_start, target_start) and same(current_end, target_end):
            continue
        if target_start >= current_end:
            setattr(clip, end_attr, target_end)
            setattr(clip, start_attr, target_start)
        else:
            if not same(current_start, target_start):
                setattr(clip, start_attr, target_start)
            if not same(getattr(clip, end_attr), target_end):
                setattr(clip, end_attr, target_end)


# ---------------------------------------------------------------- notes

def read_notes(clip):
    getter = getattr(clip, "get_all_notes_extended", None)
    if getter is not None:
        notes = getter()
    else:
        notes = clip.get_notes_extended(0, 128, -1e6, 2e6)
    out = {}
    for n in notes:
        out[n.note_id] = note_props(n)
    return out


def note_props(n):
    props = {}
    for key, attr in NOTE_FIELDS:
        value = getattr(n, attr, None)
        if value is not None:
            props[key] = num(value) if key != "p" else int(value)
    if "m" in props:
        props["m"] = bool(props["m"])
    return props


def note_key(props):
    return (round(float(props.get("t", 0.0)), 4), int(props.get("p", 0)), round(float(props.get("d", 0.0)), 4))


def note_spec(Live, props):
    kwargs = dict(pitch=int(props.get("p", 60)), start_time=float(props.get("t", 0.0)),
                  duration=float(props.get("d", 0.25)), velocity=float(props.get("v", 100.0)),
                  mute=bool(props.get("m", False)))
    for key, attr in (("pr", "probability"), ("vd", "velocity_deviation"), ("rv", "release_velocity")):
        if key in props:
            kwargs[attr] = float(props[key])
    return Live.Clip.MidiNoteSpecification(**kwargs)


def write_note(note, props):
    for key, attr in NOTE_FIELDS:
        if key in props and props[key] is not None:
            value = props[key]
            setattr(note, attr, bool(value) if key == "m" else (int(value) if key == "p" else float(value)))


# ---------------------------------------------------------------- scenes and cues

def read_scene(scene):
    return {"name": scene.name, "color": safe(lambda: scene.color, 0), "tempo": num(safe(lambda: scene.tempo, -1.0))}


def write_scene(scene, props):
    for key in ("name", "color", "tempo"):
        if key in props and props[key] is not None and not same(getattr(scene, key), props[key]):
            setattr(scene, key, props[key])


def read_cue(cue):
    return {"time": num(cue.time), "name": cue.name}
