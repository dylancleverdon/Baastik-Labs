#include "tutti/AlsMerge.h"

#include <catch2/catch_test_macros.hpp>
#include <functional>
#include <set>

using namespace tutti;

namespace
{
    juce::String track (const char* tag, int id, const char* name, int target, const char* events)
    {
        return juce::String ("<") + tag + " Id=\"" + juce::String (id) + "\"><Name><EffectiveName Value=\"" + name + "\"/></Name>"
             + "<LomId Value=\"" + juce::String (id * 7) + "\"/>"
             + "<AutomationEnvelopes><Envelopes><AutomationEnvelope Id=\"0\"><EnvelopeTarget><PointeeId Value=\""
             + juce::String (target) + "\"/></EnvelopeTarget><Automation><Events>" + events
             + "</Events></Automation></AutomationEnvelope></Envelopes></AutomationEnvelopes>"
             + "<DeviceChain><Mixer><Volume><AutomationTarget Id=\"" + juce::String (target) + "\"/></Volume></Mixer></DeviceChain>"
             + "</" + tag + ">";
    }

    std::unique_ptr<juce::XmlElement> set (const juce::String& tracks, int next = 300, const char* transport = "<Transport><LoopStart Value=\"0\"/></Transport>")
    {
        auto xml = juce::parseXML ("<Ableton Creator=\"Ableton Live 12.3.2\"><LiveSet><NextPointeeId Value=\"" + juce::String (next)
                                   + "\"/>" + transport + "<Tracks>" + tracks + "</Tracks>"
                                   + track ("MasterTrack", 1, "Main", 90, "") + "</LiveSet></Ableton>");
        REQUIRE (xml);
        return xml;
    }

    const char* ev (int n)
    {
        static juce::String s;
        s = "<FloatEvent Time=\"" + juce::String (n) + "\" Value=\"0.5\"/>";
        return s.toRawUTF8();
    }

    Json mapOf (std::initializer_list<std::pair<std::string, std::string>> items)
    {
        Json j = Json::object();
        for (const auto& [k, v] : items)
            j[k] = v;
        return j;
    }

    std::vector<std::string> names (juce::XmlElement& root)
    {
        std::vector<std::string> out;
        for (const auto& u : als::mappedTracks (root, Json::object()))
            out.push_back (u.element->getChildByName ("Name")->getChildByName ("EffectiveName")->getStringAttribute ("Value").toStdString());
        return out;
    }
}

TEST_CASE ("The same track compares equal whatever Live numbered it", "[merge]")
{
    auto a = juce::parseXML (track ("MidiTrack", 8, "Drums", 101, ev (1)));
    auto b = juce::parseXML (track ("MidiTrack", 23, "Drums", 555, ev (1)));
    auto c = juce::parseXML (track ("MidiTrack", 8, "Drums", 101, ev (2)));
    CHECK (als::canonical (*a) == als::canonical (*b));
    CHECK (als::canonical (*a) != als::canonical (*c));
}

TEST_CASE ("Imported tracks get fresh automation ids", "[merge]")
{
    auto target = set (track ("MidiTrack", 8, "Drums", 101, ""), 300);
    auto incoming = juce::parseXML (track ("MidiTrack", 8, "Keys", 101, ev (4)));
    auto imported = als::importTrack (*target, *incoming);
    CHECK (imported->getIntAttribute ("Id") != 8); // track id clash resolved
    auto* at = imported->getChildByName ("DeviceChain")->getChildByName ("Mixer")->getChildByName ("Volume")->getChildByName ("AutomationTarget");
    CHECK (at->getIntAttribute ("Id") == 300);
    auto* pointee = imported->getChildByName ("AutomationEnvelopes")->getChildByName ("Envelopes")->getChildByName ("AutomationEnvelope")
                        ->getChildByName ("EnvelopeTarget")->getChildByName ("PointeeId");
    CHECK (pointee->getIntAttribute ("Value") == 300);
    CHECK (target->getChildByName ("LiveSet")->getChildByName ("NextPointeeId")->getIntAttribute ("Value") == 301);
}

TEST_CASE ("Track-level three-way merge", "[merge]")
{
    const auto baseMap = mapOf ({ { "T0", "ea" }, { "T1", "eb" }, { "R0", "er" }, { "M", "em" } });
    auto base = set (track ("MidiTrack", 10, "Drums", 101, "") + track ("AudioTrack", 11, "Vox", 102, "")
                     + track ("ReturnTrack", 12, "Reverb", 103, ""));

    // Ours (the current snapshot) changed Vox's automation since the base.
    auto ours = set (track ("MidiTrack", 10, "Drums", 101, "") + track ("AudioTrack", 11, "Vox", 102, ev (8))
                     + track ("ReturnTrack", 12, "Reverb", 103, ""));
    // The new save changed Drums, added Keys after it, and was made on another computer (other ids).
    auto theirs = set (track ("MidiTrack", 40, "Drums", 201, ev (3)) + track ("MidiTrack", 41, "Keys", 202, ev (5))
                       + track ("AudioTrack", 42, "Vox", 203, "") + track ("ReturnTrack", 43, "Reverb", 204, ""),
                       500, "<Transport><LoopStart Value=\"16\"/></Transport>");
    const auto theirsMap = mapOf ({ { "T0", "ea" }, { "T1", "ek" }, { "T2", "eb" }, { "R0", "er" }, { "M", "em" },
                                    { "T1/A0", "clip-k" } });
    const Json theirsNotes { { "clip-k", Json::array ({ "n1", "n2" }) } };

    SECTION ("changes on different tracks combine")
    {
        auto r = als::merge (*base, baseMap, *ours, baseMap, Json::object(), *theirs, theirsMap, theirsNotes, false);
        REQUIRE (r.ok());
        CHECK (names (*r.set) == std::vector<std::string> { "Drums", "Keys", "Vox", "Reverb", "Main" });
        CHECK (r.conflicts.empty());
        CHECK (r.map["T0"] == "ea");
        CHECK (r.map["T1"] == "ek");
        CHECK (r.map["T2"] == "eb");
        CHECK (r.map["R0"] == "er");
        CHECK (r.map["T1/A0"] == "clip-k");
        CHECK (r.notes["clip-k"].size() == 2);
        // Drums came from theirs (its event is there), Vox kept ours (its event too).
        const auto merged = r.set->toString();
        CHECK (merged.contains ("Time=\"3\""));
        CHECK (merged.contains ("Time=\"8\""));
        // Settings outside the tracks (the transport here) come from ours.
        CHECK (r.set->getChildByName ("LiveSet")->getChildByName ("Transport")->getChildByName ("LoopStart")->getIntAttribute ("Value") == 0);
    }

    SECTION ("a clash keeps ours unless theirs wins")
    {
        auto clash = set (track ("MidiTrack", 10, "Drums", 101, "") + track ("AudioTrack", 11, "Vox", 102, ev (9))
                          + track ("ReturnTrack", 12, "Reverb", 103, ""));
        auto keep = als::merge (*base, baseMap, *ours, baseMap, Json::object(), *clash, baseMap, Json::object(), false);
        CHECK (keep.conflicts == std::vector<std::string> { "eb" });
        CHECK (keep.set->toString().contains ("Time=\"8\""));
        auto win = als::merge (*base, baseMap, *ours, baseMap, Json::object(), *clash, baseMap, Json::object(), true);
        CHECK (win.set->toString().contains ("Time=\"9\""));
        CHECK_FALSE (win.set->toString().contains ("Time=\"8\""));
    }

    SECTION ("a track deleted in the save is deleted, unless ours changed it")
    {
        auto deleted = set (track ("MidiTrack", 10, "Drums", 101, "") + track ("ReturnTrack", 12, "Reverb", 103, ""));
        const auto deletedMap = mapOf ({ { "T0", "ea" }, { "R0", "er" }, { "M", "em" } });
        auto r = als::merge (*base, baseMap, *base, baseMap, Json::object(), *deleted, deletedMap, Json::object(), false);
        CHECK (names (*r.set) == std::vector<std::string> { "Drums", "Reverb", "Main" });
        auto kept = als::merge (*base, baseMap, *ours, baseMap, Json::object(), *deleted, deletedMap, Json::object(), false);
        CHECK (names (*kept.set) == std::vector<std::string> { "Drums", "Vox", "Reverb", "Main" });
    }
}

TEST_CASE ("Personal state comes from this computer's own file", "[merge]")
{
    auto snapshot = set (track ("MidiTrack", 10, "Drums", 101, ""), 300, "<Transport><LoopStart Value=\"0\"/></Transport>");
    auto mine = set (track ("MidiTrack", 10, "Drums", 101, ""), 300, "<Transport><LoopStart Value=\"32\"/></Transport>");
    als::keepPersonalState (*snapshot, Json::object(), *mine, Json::object());
    CHECK (snapshot->getChildByName ("LiveSet")->getChildByName ("Transport")->getChildByName ("LoopStart")->getIntAttribute ("Value") == 32);
}

namespace
{
    juce::String grouped (const char* tag, int id, const char* name, int target, int group, const char* events = "")
    {
        auto t = track (tag, id, name, target, events);
        return t.replace ("<Name>", "<TrackGroupId Value=\"" + juce::String (group) + "\"/><Name>");
    }
}

TEST_CASE ("Taking someone's change to a group keeps its members in it", "[merge]")
{
    // Wilson changed the group track itself (its volume automation); ours didn't touch it.
    const auto map = mapOf ({ { "T0", "eg" }, { "T1", "ea" }, { "T2", "eb" }, { "M", "em" } });
    auto base = set (grouped ("GroupTrack", 20, "Drums", 101, -1) + grouped ("AudioTrack", 21, "Kick", 102, 20)
                     + grouped ("AudioTrack", 22, "Snare", 103, 20));
    auto ours = set (grouped ("GroupTrack", 20, "Drums", 101, -1) + grouped ("AudioTrack", 21, "Kick", 102, 20, ev (1))
                     + grouped ("AudioTrack", 22, "Snare", 103, 20));
    auto theirs = set (grouped ("GroupTrack", 20, "Drums", 101, -1, ev (7)) + grouped ("AudioTrack", 21, "Kick", 102, 20)
                       + grouped ("AudioTrack", 22, "Snare", 103, 20));
    auto r = als::merge (*base, map, *ours, map, Json::object(), *theirs, map, Json::object(), false);
    REQUIRE (r.ok());
    CHECK (r.repairs == 0);
    auto* tracks = r.set->getChildByName ("LiveSet")->getChildByName ("Tracks");
    const int groupId = tracks->getChildElement (0)->getIntAttribute ("Id");
    CHECK (groupId == 20);
    CHECK (tracks->getChildElement (1)->getChildByName ("TrackGroupId")->getIntAttribute ("Value") == groupId);
    CHECK (tracks->getChildElement (2)->getChildByName ("TrackGroupId")->getIntAttribute ("Value") == groupId);
    CHECK (r.set->toString().contains ("Time=\"7\""));
}

TEST_CASE ("Broken groups are repaired so Live can open the Set", "[merge]")
{
    // A member of a group that's gone, an empty group, and a member away from its group.
    auto s = set (grouped ("AudioTrack", 32, "Lost", 103, 99) + grouped ("GroupTrack", 30, "Empty", 101, -1)
                  + grouped ("GroupTrack", 31, "Bus", 102, -1) + grouped ("AudioTrack", 34, "Plain", 105, -1)
                  + grouped ("AudioTrack", 33, "Far", 104, 31));
    CHECK (als::repairGroups (*s) > 0);
    CHECK (names (*s) == std::vector<std::string> { "Lost", "Bus", "Far", "Plain", "Main" });
    auto* tracks = s->getChildByName ("LiveSet")->getChildByName ("Tracks");
    CHECK (tracks->getChildElement (0)->getChildByName ("TrackGroupId")->getIntAttribute ("Value") == -1);
    CHECK (als::repairGroups (*s) == 0);
}

TEST_CASE ("A group renumbered by an earlier Tutti gets its members back", "[merge]")
{
    // What 0.1.67 wrote: the group got a new id, its members still point at the old one.
    auto s = set (grouped ("GroupTrack", 50, "Drums", 101, -1) + grouped ("AudioTrack", 21, "Kick", 102, 20)
                  + grouped ("AudioTrack", 22, "Snare", 103, 20) + grouped ("MidiTrack", 23, "Keys", 104, -1));
    Json map = mapOf ({ { "T0", "eg" }, { "T1", "ea" }, { "T2", "eb" }, { "T3", "ek" }, { "T3/D0", "ed" } });
    CHECK (als::repairGroups (*s, map) > 0);
    CHECK (names (*s) == std::vector<std::string> { "Drums", "Kick", "Snare", "Keys", "Main" });
    auto* tracks = s->getChildByName ("LiveSet")->getChildByName ("Tracks");
    CHECK (tracks->getChildElement (1)->getChildByName ("TrackGroupId")->getIntAttribute ("Value") == 50);
    CHECK (tracks->getChildElement (2)->getChildByName ("TrackGroupId")->getIntAttribute ("Value") == 50);
    CHECK (map["T3/D0"] == "ed");
}

TEST_CASE ("Repeated pointee ids are renumbered so Live doesn't call the Set corrupt", "[merge]")
{
    // What a merge could write before: a track brought in from someone else's save kept ids
    // (its track pointees, MIDI controller targets) that a track here already used.
    const juce::String extra = "<DeviceChain><MainSequencer><Pointee Id=\"120\"/></MainSequencer></DeviceChain>"
                               "<ControllerTargets.0 Id=\"121\"/>";
    auto withExtras = [&] (const char* tag, int id, const char* name, int target) {
        return track (tag, id, name, target, ev (1)).replace ("</" + juce::String (tag) + ">", extra + "</" + tag + ">");
    };
    auto s = set (withExtras ("MidiTrack", 8, "Drums", 101) + withExtras ("AudioTrack", 9, "Vox", 101), 102);
    CHECK (als::repairPointees (*s) == 3);
    std::set<int> ids;
    int count = 0, maxId = 0;
    std::function<void (juce::XmlElement&)> walk = [&] (juce::XmlElement& e) {
        const auto tag = e.getTagName();
        if (e.hasAttribute ("Id") && (tag.endsWith ("Target") || tag == "Pointee" || tag.startsWith ("ControllerTargets.")))
        {
            ids.insert (e.getIntAttribute ("Id"));
            maxId = std::max (maxId, e.getIntAttribute ("Id"));
            ++count;
        }
        for (auto* c : e.getChildIterator())
            walk (*c);
    };
    walk (*s);
    CHECK ((int) ids.size() == count);
    auto* liveSet = s->getChildByName ("LiveSet");
    CHECK (liveSet->getChildByName ("NextPointeeId")->getIntAttribute ("Value") > maxId);
    // Vox's volume automation follows its renumbered target.
    auto* vox = liveSet->getChildByName ("Tracks")->getChildElement (1);
    const int volume = vox->getChildByName ("DeviceChain")->getChildByName ("Mixer")->getChildByName ("Volume")
                           ->getChildByName ("AutomationTarget")->getIntAttribute ("Id");
    CHECK (volume != 101);
    CHECK (vox->toString().contains ("<PointeeId Value=\"" + juce::String (volume) + "\""));
    CHECK (als::repairPointees (*s) == 0);
}

TEST_CASE ("A track taken from someone else's save gets fresh pointee ids", "[merge]")
{
    auto s = set (track ("MidiTrack", 8, "Drums", 101, ev (1)).replace ("</MidiTrack>", "<Pointee Id=\"150\"/></MidiTrack>"), 160);
    auto theirs = juce::parseXML (track ("AudioTrack", 9, "Vox", 101, ev (1)).replace ("</AudioTrack>", "<Pointee Id=\"150\"/></AudioTrack>"));
    auto copy = als::importTrack (*s, *theirs);
    CHECK (copy->getChildByName ("Pointee")->getIntAttribute ("Id") >= 160);
    s->getChildByName ("LiveSet")->getChildByName ("Tracks")->addChildElement (copy.release());
    CHECK (als::repairPointees (*s) == 0);
}
