#include "tutti/AlsMerge.h"

#include <functional>
#include <map>
#include <set>

namespace tutti::als
{
    namespace
    {
        juce::XmlElement* liveSet (juce::XmlElement& root) { return root.getChildByName ("LiveSet"); }

        int indexOf (juce::XmlElement& parent, const juce::XmlElement* child)
        {
            for (int i = 0; i < parent.getNumChildElements(); ++i)
                if (parent.getChildElement (i) == child)
                    return i;
            return -1;
        }

        juce::XmlElement* masterOf (juce::XmlElement& set)
        {
            if (auto* m = set.getChildByName ("MasterTrack"))
                return m;
            return set.getChildByName ("MainTrack");
        }

        bool isTrackTag (const juce::XmlElement& e)
        {
            return e.hasTagName ("MidiTrack") || e.hasTagName ("AudioTrack") || e.hasTagName ("GroupTrack")
                || e.hasTagName ("ReturnTrack");
        }

        // Personal or volatile bits that shouldn't count as a change to a track.
        bool isNoise (const juce::String& tag)
        {
            static const char* parts[] = { "View", "Selected", "Folded", "Collapsed", "LomId", "Pointee", "SavedPlaying",
                                           "IsArmed", "Solo", "Monitoring", "Highlighted" };
            for (auto* p : parts)
                if (tag.contains (p))
                    return true;
            return false;
        }

        void strip (juce::XmlElement& e)
        {
            e.removeAttribute ("Id");
            for (int i = e.getNumChildElements(); --i >= 0;)
            {
                auto* c = e.getChildElement (i);
                if (isNoise (c->getTagName()))
                    e.removeChildElement (c, true);
                else
                    strip (*c);
            }
        }

        void forEach (juce::XmlElement& e, const std::function<void (juce::XmlElement&)>& fn)
        {
            fn (e);
            for (auto* c : e.getChildIterator())
                forEach (*c, fn);
        }

        // Elements whose Id is a "pointee" id: one number space for the whole Set, which Live
        // requires to be unique ("non unique pointee IDs").
        bool isPointee (const juce::XmlElement& e)
        {
            if (! e.hasAttribute ("Id"))
                return false;
            const auto tag = e.getTagName();
            return tag.endsWith ("Target") || tag == "Pointee" || tag.startsWith ("ControllerTargets.");
        }

        int nextPointeeId (juce::XmlElement& set)
        {
            int next = 0;
            if (auto* n = set.getChildByName ("NextPointeeId"))
                next = n->getIntAttribute ("Value");
            forEach (set, [&] (juce::XmlElement& e) {
                if (isPointee (e))
                    next = std::max (next, e.getIntAttribute ("Id") + 1);
            });
            return next;
        }

        void setNextPointeeId (juce::XmlElement& set, int value)
        {
            auto* n = set.getChildByName ("NextPointeeId");
            if (n == nullptr)
                n = set.createNewChildElement ("NextPointeeId");
            n->setAttribute ("Value", value);
        }

        // Paths in a structure map under a track ("T3/D0" for "T3"), re-rooted at a new path.
        void copySubMap (const Json& from, const std::string& oldPath, const std::string& newPath, Json& to)
        {
            if (! from.is_object())
                return;
            for (auto it = from.begin(); it != from.end(); ++it)
            {
                const auto& key = it.key();
                if (key == oldPath)
                    to[newPath] = it.value();
                else if (key.rfind (oldPath + "/", 0) == 0)
                    to[newPath + key.substr (oldPath.size())] = it.value();
            }
        }

        std::vector<std::string> clipIdsUnder (const Json& map, const std::string& path)
        {
            std::vector<std::string> out;
            if (map.is_object())
                for (auto it = map.begin(); it != map.end(); ++it)
                    if (it.key().rfind (path + "/", 0) == 0 && it.value().is_string()
                        && (it.key().find ("/A") != std::string::npos || it.key().find ("/L") != std::string::npos))
                        out.push_back (it.value().get<std::string>());
            return out;
        }
    }

    std::vector<TrackUnit> mappedTracks (juce::XmlElement& root, const Json& map)
    {
        std::vector<TrackUnit> out;
        auto* set = liveSet (root);
        if (set == nullptr)
            return out;
        int t = 0, r = 0;
        if (auto* tracks = set->getChildByName ("Tracks"))
            for (auto* e : tracks->getChildIterator())
            {
                if (! isTrackTag (*e))
                    continue;
                const bool isReturn = e->hasTagName ("ReturnTrack");
                const auto path = (isReturn ? "R" : "T") + std::to_string (isReturn ? r++ : t++);
                out.push_back ({ str (map, path.c_str()), path, e });
            }
        if (auto* m = masterOf (*set))
            out.push_back ({ str (map, "M"), "M", m });
        return out;
    }

    juce::String canonical (const juce::XmlElement& track)
    {
        juce::XmlElement copy (track);
        strip (copy);
        return copy.toString (juce::XmlElement::TextFormat().withoutHeader().singleLine());
    }

    namespace
    {
        bool isGroupable (const juce::XmlElement& e)
        {
            return e.hasTagName ("MidiTrack") || e.hasTagName ("AudioTrack") || e.hasTagName ("GroupTrack");
        }

        int groupOf (const juce::XmlElement& e)
        {
            if (auto* g = e.getChildByName ("TrackGroupId"))
                return g->getIntAttribute ("Value", -1);
            return -1;
        }

        void setGroupOf (juce::XmlElement& e, int id)
        {
            if (auto* g = e.getChildByName ("TrackGroupId"))
                g->setAttribute ("Value", id);
        }
    }

    int repairPointees (juce::XmlElement& root)
    {
        auto* set = liveSet (root);
        if (set == nullptr)
            return 0;
        int next = nextPointeeId (*set);
        std::set<int> seen;
        int fixes = 0;
        // Each track is a unit: a clashing id gets a fresh number, and the pointers to it inside
        // that same track follow (that's where Live's automation looks for them).
        auto fixUnit = [&] (juce::XmlElement& unit, const std::function<bool (juce::XmlElement&)>& skip) {
            std::map<int, int> renumbered;
            std::function<void (juce::XmlElement&)> walk = [&] (juce::XmlElement& e) {
                if (skip && skip (e))
                    return;
                if (isPointee (e))
                {
                    const int id = e.getIntAttribute ("Id");
                    if (! seen.insert (id).second)
                    {
                        renumbered[id] = next;
                        seen.insert (next);
                        e.setAttribute ("Id", next++);
                        ++fixes;
                    }
                }
                for (auto* c : e.getChildIterator())
                    walk (*c);
            };
            walk (unit);
            if (renumbered.empty())
                return;
            std::function<void (juce::XmlElement&)> remap = [&] (juce::XmlElement& e) {
                if (skip && skip (e))
                    return;
                if (e.hasTagName ("PointeeId"))
                    if (auto it = renumbered.find (e.getIntAttribute ("Value")); it != renumbered.end())
                        e.setAttribute ("Value", it->second);
                for (auto* c : e.getChildIterator())
                    remap (*c);
            };
            remap (unit);
        };
        auto* tracks = set->getChildByName ("Tracks");
        fixUnit (*set, [tracks] (juce::XmlElement& e) { return &e == tracks; });
        if (tracks != nullptr)
            for (auto* t : tracks->getChildIterator())
                fixUnit (*t, {});
        if (fixes > 0)
            setNextPointeeId (*set, next);
        return fixes;
    }

    int repairGroups (juce::XmlElement& root)
    {
        int fixes = repairPointees (root);
        auto* set = liveSet (root);
        auto* tracks = set != nullptr ? set->getChildByName ("Tracks") : nullptr;
        if (tracks == nullptr)
            return fixes;
        for (int pass = 0; pass < 16; ++pass)
        {
            std::vector<juce::XmlElement*> list, others;
            for (auto* e : tracks->getChildIterator())
                (isGroupable (*e) ? list : others).push_back (e);
            std::map<int, juce::XmlElement*> groups;
            for (auto* e : list)
                if (e->hasTagName ("GroupTrack"))
                    groups[e->getIntAttribute ("Id")] = e;

            // Members of a group that isn't there (or of themselves, or in a loop) leave it.
            // Live writes a group's members right after it, so a member whose group id is wrong
            // (an earlier Tutti renumbered the group) goes back to the group it follows.
            bool changed = false;
            for (size_t i = 0; i < list.size(); ++i)
            {
                auto* e = list[i];
                const int g = groupOf (*e);
                if (g == -1)
                    continue;
                if (groups.count (g) == 0 && i > 0)
                {
                    auto* prev = list[i - 1];
                    const int adopt = prev->hasTagName ("GroupTrack") ? prev->getIntAttribute ("Id") : groupOf (*prev);
                    if (adopt != -1 && adopt != e->getIntAttribute ("Id") && groups.count (adopt) != 0)
                    {
                        setGroupOf (*e, adopt);
                        ++fixes;
                        changed = true;
                        continue;
                    }
                }
                bool bad = groups.count (g) == 0;
                std::set<juce::XmlElement*> seen { e };
                for (auto* up = bad ? nullptr : groups[g]; up != nullptr && ! bad;)
                {
                    if (! seen.insert (up).second)
                        bad = true;
                    const int ug = groupOf (*up);
                    up = ug == -1 ? nullptr : (groups.count (ug) != 0 ? groups[ug] : nullptr);
                }
                if (bad)
                {
                    setGroupOf (*e, -1);
                    ++fixes;
                    changed = true;
                }
            }

            // Groups with no members are removed (Live does the same when a group empties).
            std::map<int, int> members;
            for (auto* e : list)
                if (groupOf (*e) != -1)
                    ++members[groupOf (*e)];
            for (auto& [id, g] : groups)
                if (members[id] == 0)
                {
                    tracks->removeChildElement (g, true);
                    ++fixes;
                    changed = true;
                }
            if (changed)
                continue;

            // Each group's members right after it, in their order (nested groups too).
            std::map<int, std::vector<juce::XmlElement*>> children;
            std::vector<juce::XmlElement*> top;
            for (auto* e : list)
                (groupOf (*e) == -1 ? top : children[groupOf (*e)]).push_back (e);
            std::vector<juce::XmlElement*> order;
            std::function<void (juce::XmlElement*)> emit = [&] (juce::XmlElement* e) {
                order.push_back (e);
                if (e->hasTagName ("GroupTrack"))
                    for (auto* c : children[e->getIntAttribute ("Id")])
                        emit (c);
            };
            for (auto* e : top)
                emit (e);
            if (order != list)
            {
                ++fixes;
                for (auto* e : list)
                    tracks->removeChildElement (e, false);
                for (auto* e : others)
                    tracks->removeChildElement (e, false);
                for (auto* e : order)
                    tracks->addChildElement (e);
                for (auto* e : others)
                    tracks->addChildElement (e);
            }
            break;
        }
        return fixes;
    }

    int repairGroups (juce::XmlElement& root, Json& map)
    {
        // Same as above, keeping the structure map's "T<i>" paths pointing at the same tracks.
        auto* set = liveSet (root);
        auto* tracks = set != nullptr ? set->getChildByName ("Tracks") : nullptr;
        if (tracks == nullptr)
            return 0;
        std::map<const juce::XmlElement*, std::string> oldPath;
        {
            int t = 0;
            for (auto* e : tracks->getChildIterator())
                if (isTrackTag (*e) && ! e->hasTagName ("ReturnTrack"))
                    oldPath[e] = "T" + std::to_string (t++);
        }
        const int fixes = repairGroups (root);
        if (fixes == 0 || ! map.is_object())
            return fixes;
        Json out = Json::object();
        for (auto it = map.begin(); it != map.end(); ++it)
            if (it.key()[0] != 'T')
                out[it.key()] = it.value();
        int t = 0;
        for (auto* e : tracks->getChildIterator())
            if (isTrackTag (*e) && ! e->hasTagName ("ReturnTrack"))
            {
                const auto newPath = "T" + std::to_string (t++);
                if (auto p = oldPath.find (e); p != oldPath.end())
                    copySubMap (map, p->second, newPath, out);
            }
        map = out;
        return fixes;
    }

    std::unique_ptr<juce::XmlElement> importTrack (juce::XmlElement& root, const juce::XmlElement& track,
                                                   const juce::XmlElement* replacing)
    {
        auto copy = std::make_unique<juce::XmlElement> (track);
        auto* set = liveSet (root);
        if (set == nullptr)
            return copy;

        // Fresh automation/modulation target ids, and the pointers to them inside the track.
        int next = nextPointeeId (*set);
        std::map<juce::String, int> renumbered;
        forEach (*copy, [&] (juce::XmlElement& e) {
            if (isPointee (e))
            {
                renumbered[e.getStringAttribute ("Id")] = next;
                e.setAttribute ("Id", next++);
            }
        });
        forEach (*copy, [&] (juce::XmlElement& e) {
            if (e.hasTagName ("PointeeId"))
                if (auto it = renumbered.find (e.getStringAttribute ("Value")); it != renumbered.end())
                    e.setAttribute ("Value", it->second);
        });
        setNextPointeeId (*set, next);

        // The track's own id must not clash with another track's.
        std::set<int> trackIds;
        if (auto* tracks = set->getChildByName ("Tracks"))
            for (auto* e : tracks->getChildIterator())
                if (e != replacing)
                    trackIds.insert (e->getIntAttribute ("Id"));
        if (trackIds.count (copy->getIntAttribute ("Id")) != 0)
            copy->setAttribute ("Id", (trackIds.empty() ? 0 : *trackIds.rbegin()) + 1);
        return copy;
    }

    MergeResult merge (const juce::XmlElement& baseIn, const Json& baseMap,
                       const juce::XmlElement& oursIn, const Json& oursMap, const Json& oursNotes,
                       const juce::XmlElement& theirsIn, const Json& theirsMap, const Json& theirsNotes,
                       bool theirsWins)
    {
        MergeResult result;
        juce::XmlElement base (baseIn), theirs (theirsIn);
        result.set = std::make_unique<juce::XmlElement> (oursIn);

        auto* outSet = liveSet (*result.set);
        auto* outTracks = outSet != nullptr ? outSet->getChildByName ("Tracks") : nullptr;
        if (outTracks == nullptr || liveSet (theirs) == nullptr)
        {
            result.set.reset();
            result.error = "not a Live Set";
            return result;
        }

        std::map<std::string, juce::String> baseCanon;
        for (const auto& u : mappedTracks (base, baseMap))
            if (! u.id.empty())
                baseCanon[u.id] = canonical (*u.element);

        auto oursUnits = mappedTracks (*result.set, oursMap);
        std::map<std::string, juce::XmlElement*> oursById;
        for (const auto& u : oursUnits)
            if (! u.id.empty())
                oursById[u.id] = u.element;

        auto theirsUnits = mappedTracks (theirs, theirsMap);
        std::set<std::string> theirsIds;
        for (const auto& u : theirsUnits)
            if (! u.id.empty())
                theirsIds.insert (u.id);

        std::set<std::string> takenFromTheirs;
        std::map<int, int> renamedGroups; // a group from theirs given a new id: theirs id -> new id

        // Tracks the new save changed or added.
        juce::XmlElement* previousInOutput = nullptr;
        for (const auto& u : theirsUnits)
        {
            if (u.id.empty())
                continue;
            const auto f = canonical (*u.element);
            auto b = baseCanon.find (u.id);
            auto s = oursById.find (u.id);
            const bool isMaster = u.path == "M";

            if (s == oursById.end())
            {
                if (b == baseCanon.end() || f != b->second)
                {
                    // New in theirs, or changed in theirs after ours deleted it.
                    if (b != baseCanon.end())
                    {
                        result.conflicts.push_back (u.id);
                        if (! theirsWins)
                            continue;
                    }
                    auto copy = importTrack (*result.set, *u.element);
                    if (copy->hasTagName ("GroupTrack") && copy->getIntAttribute ("Id") != u.element->getIntAttribute ("Id"))
                        renamedGroups[u.element->getIntAttribute ("Id")] = copy->getIntAttribute ("Id");
                    if (auto it = renamedGroups.find (groupOf (*copy)); it != renamedGroups.end())
                        setGroupOf (*copy, it->second);
                    auto* raw = copy.release();
                    if (previousInOutput != nullptr)
                        outTracks->insertChildElement (raw, indexOf (*outTracks, previousInOutput) + 1);
                    else
                        outTracks->insertChildElement (raw, 0);
                    previousInOutput = raw;
                    takenFromTheirs.insert (u.id);
                }
                continue;
            }

            const auto sc = canonical (*s->second);
            bool take = false;
            if (b == baseCanon.end() || f == b->second || f == sc)
                take = false;
            else if (sc == b->second)
                take = true;
            else
            {
                result.conflicts.push_back (u.id);
                take = theirsWins;
            }

            if (take)
            {
                auto copy = importTrack (*result.set, *u.element, s->second);
                if (copy->hasTagName ("GroupTrack") && copy->getIntAttribute ("Id") != u.element->getIntAttribute ("Id"))
                    renamedGroups[u.element->getIntAttribute ("Id")] = copy->getIntAttribute ("Id");
                if (auto it = renamedGroups.find (groupOf (*copy)); it != renamedGroups.end())
                    setGroupOf (*copy, it->second);
                auto* parent = isMaster ? outSet : outTracks;
                const int index = indexOf (*parent, s->second);
                parent->removeChildElement (s->second, true);
                auto* raw = copy.release();
                parent->insertChildElement (raw, index);
                s->second = raw;
                takenFromTheirs.insert (u.id);
            }
            if (! isMaster)
                previousInOutput = s->second;
        }

        // Tracks the new save deleted (and ours didn't change since the base).
        for (const auto& [id, canon] : baseCanon)
        {
            if (theirsIds.count (id) != 0)
                continue;
            auto s = oursById.find (id);
            if (s == oursById.end() || s->second == nullptr || s->second->hasTagName ("MasterTrack") || s->second->hasTagName ("MainTrack"))
                continue;
            if (canonical (*s->second) != canon)
            {
                result.conflicts.push_back (id);
                if (! theirsWins)
                    continue;
            }
            outTracks->removeChildElement (s->second, true);
            s->second = nullptr;
        }

        // Live won't open a Set with an empty or broken group: fix those before mapping paths.
        // (Elements removed here are only ever empty groups, so nothing below points at them.)
        std::set<juce::XmlElement*> before;
        for (auto* e : outTracks->getChildIterator())
            before.insert (e);
        if (const int fixed = repairGroups (*result.set); fixed > 0)
            result.repairs = fixed;
        std::set<juce::XmlElement*> after;
        for (auto* e : outTracks->getChildIterator())
            after.insert (e);
        for (auto& [id, element] : oursById)
            if (element != nullptr && after.count (element) == 0 && before.count (element) != 0)
                element = nullptr;

        // The merged structure map and note orders, from whichever side each track came from.
        auto theirsPath = [&] (const std::string& id) {
            for (const auto& u : theirsUnits)
                if (u.id == id)
                    return u.path;
            return std::string();
        };
        auto oursPath = [&] (const std::string& id) {
            for (const auto& u : oursUnits)
                if (u.id == id)
                    return u.path;
            return std::string();
        };
        result.notes = oursNotes.is_object() ? oursNotes : Json::object();
        // Rebuild in output order: walk the output tracks and look each one up.
        std::map<juce::XmlElement*, std::pair<std::string, bool>> origin; // element -> (id, fromTheirs)
        for (const auto& [id, element] : oursById)
            if (element != nullptr)
                origin[element] = { id, takenFromTheirs.count (id) != 0 };
        for (auto* e : outTracks->getChildIterator())
            if (origin.count (e) == 0)
            {
                // Inserted from theirs: identify by canonical form.
                const auto c = canonical (*e);
                for (const auto& u : theirsUnits)
                    if (takenFromTheirs.count (u.id) != 0 && oursById.count (u.id) == 0 && canonical (*u.element) == c)
                        origin[e] = { u.id, true };
            }
        if (auto* m = masterOf (*outSet); m != nullptr && origin.count (m) == 0)
            origin[m] = { str (oursMap, "M"), false };

        for (const auto& u : mappedTracks (*result.set, Json::object()))
        {
            auto it = origin.find (u.element);
            if (it == origin.end() || it->second.first.empty())
                continue;
            const auto& [id, fromTheirs] = it->second;
            const auto source = fromTheirs ? theirsPath (id) : oursPath (id);
            copySubMap (fromTheirs ? theirsMap : oursMap, source, u.path, result.map);
            if (fromTheirs)
                for (const auto& clip : clipIdsUnder (theirsMap, source))
                    if (theirsNotes.is_object() && theirsNotes.contains (clip))
                        result.notes[clip] = theirsNotes[clip];
        }
        // Scenes and locators: from ours.
        if (oursMap.is_object())
            for (auto it = oursMap.begin(); it != oursMap.end(); ++it)
                if (it.key()[0] == 'S' || it.key()[0] == 'Q')
                    result.map[it.key()] = it.value();

        result.fromTheirs.assign (takenFromTheirs.begin(), takenFromTheirs.end());
        return result;
    }

    void keepPersonalState (juce::XmlElement& snapshot, const Json&, juce::XmlElement& mine, const Json&)
    {
        auto* to = liveSet (snapshot);
        auto* from = liveSet (mine);
        if (to == nullptr || from == nullptr)
            return;
        // Transport (loop region, playhead, punch, metronome) and the Set's view are personal.
        for (int i = 0; i < from->getNumChildElements(); ++i)
        {
            auto* e = from->getChildElement (i);
            const auto tag = e->getTagName();
            if (tag != "Transport" && ! tag.contains ("View"))
                continue;
            if (auto* existing = to->getChildByName (tag))
                to->replaceChildElement (existing, new juce::XmlElement (*e));
        }
    }
}
