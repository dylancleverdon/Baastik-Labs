#pragma once

#include "Net.h"
#include "tutti/AudioFiles.h"
#include "tutti/Session.h"
#include "tutti/Als.h"
#include "tutti/Store.h"
#include "tutti/Tailscale.h"

#include <deque>
#include <functional>
#include <map>
#include <mutex>
#include <set>

namespace tutti
{
    // What pressSaveInLive did.
    enum SaveKeyResult { saveKeyPressed = 0, saveKeyNeedsPermission, saveKeyNoLive, saveKeyNotInFront, saveKeyBusy, saveKeyFailed,
                         saveKeyWrongSong };

    struct EngineOptions
    {
        juce::File dataDir;
        juce::File songsDir;
        int peerPort = protocol::kPeerPort;
        int localPort = protocol::kLocalPort;
        juce::String bindAddress;      // empty: Tailscale's address (or 0.0.0.0 without Tailscale)
        juce::StringArray extraPeers;  // "host:port" to probe besides Tailscale peers
        bool useTailscale = true;
        std::function<bool (const juce::File&)> openInLive; // defaults to platform::openInLive
        // Presses Save (Cmd+S / Ctrl+S) in Live for the person. bringToFront: they clicked a
        // button, so Live may be brought forward; otherwise only if Live is already in front.
        // Empty: this Tutti can't (the headless peer).
        std::function<int (bool bringToFront, const std::string& expectedSong)> pressSaveInLive;
        // True while Live shows a Save dialog (pressing Save made Live ask where to save).
        std::function<bool()> saveDialogShowing;
        juce::String appVersion;
        juce::String os;
        juce::String name;             // default display name (else Tailscale's or the computer's)
    };

    // What the UI shows. Rebuilt on request; cheap enough for a few people.
    struct EngineView
    {
        struct Peer
        {
            std::string peer, name, addr, os, app;
            int color = 0;
            bool hosting = false;      // Player 1 of a session we could join
            std::string sessionId, song;
            int members = 0;
        };
        struct Member
        {
            MemberInfo info;
            bool isPlayer1 = false, isMe = false;
            std::string trackName;     // where they are
            double bar = 0;
            bool playing = false, recording = false;
        };
        struct Idea
        {
            std::string track, orig, by, byName, name, origName;
        };

        bool tailscaleInstalled = false, tailscaleRunning = false;
        std::string selfAddress;
        bool liveConnected = false, liveBound = false;
        bool liveNeedsRestart = false;     // Tutti was updated; Live still runs the old script
        std::string liveVersion, liveStatus;
        std::vector<Peer> peers;
        Session::Role role = Session::Role::idle;
        SessionInfo session;
        std::vector<Member> members;
        std::vector<std::string> joinRequests, p1Requests; // peer ids
        bool canTakeOver = false, askedForP1 = false, handingOver = false;
        std::vector<Idea> ideas;
        int staleCount = 0;
        int filesWaiting = 0, previewsWaiting = 0;
        std::vector<std::string> notices;
        std::string playRequestBy;     // someone asked everyone to play together (ask mode)
        double playRequestPos = 0;
        std::string myName;
        int myColor = 0;
        std::string playTogetherMode;  // "ask", "auto", "never"
        std::string startStatus;       // progress while starting a session

        struct Version
        {
            std::string id, when, byName, label, summary;
            bool current = false;
        };
        bool updateAvailable = false;  // someone saved changes this Live doesn't have yet
        std::string updateBy;
        std::vector<Version> versions; // newest first
        std::string songFile;          // the session song on this computer (Music/Tutti/...)
        bool updateWhenStopped = false; // an update is waiting for Live to stop playing
        struct Transfer
        {
            bool active = false;
            int64_t done = 0, total = 0;   // bytes
            double bytesPerSecond = 0, secondsLeft = -1;
            double quietFor = 0;           // seconds since the last byte
            bool stalled = false;
            std::string who;               // who it's from / to
        };
        Transfer download, upload;
        bool canSaveForYou = false;    // Tutti can press Save in Live (the app, not the headless peer)
        bool autoSave = true;          // save by itself after plugin changes
        int autoSaveSeconds = 60;      // at most once every this many seconds (0 = off)
        std::string linkedFolder;      // this song's project folder on this computer, if linked
        bool saveNeedsPermission = false; // macOS hasn't allowed Tutti to press keys yet
        bool autoGet = true;           // load others' saves by itself when it's safe
        std::vector<std::string> activity;      // "21:04  Wilson saved", newest first
        std::vector<std::string> pluginProblems; // plugins this song uses that this computer lacks
        std::vector<std::string> trusted;       // names of people let in without asking
        std::string continueSong;      // the last session's song file here, to continue it
        std::string continueName;
        bool lockTracks = false;       // the session's track lock (Player 1's setting)
        bool canChangeLock = false;    // I'm Player 1 (or not in a session)
        int undoSteps = 0;             // my own changes I can undo
        struct Message
        {
            std::string when, who, text, track;  // track: a ping's track (entity id), else empty
            double time = 0;                     // a ping's position in beats
        };
        std::vector<Message> messages;  // newest first
        std::vector<std::string> pluginTable;  // "Serum 2 (VST3): you, Wilson | missing: Sam"
        std::string copyOffer;         // song we can save a complete copy of (after a session)
        std::vector<std::string> saveToShare;  // things I added that only travel when I save
        struct Waiting { std::string byName, what; };
        std::vector<Waiting> waitingForSave;   // things others added that arrive when they save
        std::string backupFolder;
    };

    class Engine : private Session::Listener
    {
    public:
        explicit Engine (EngineOptions);
        ~Engine() override;

        void startup();
        void shutdown();

        // Runs queued network/Live events and timers. Call often (every ~20 ms) on one thread.
        void pump();

        // Called after anything the UI shows has changed.
        std::function<void()> onChange;

        // --- actions (all on the pump thread)
        bool startSession (const juce::File& als, juce::String& error);
        void joinSession (const std::string& hostPeer);
        void leaveSession();
        void approveJoin (const std::string& peer, bool allow);
        void answerPlayer1Request (const std::string& peer, bool allow);
        void requestPlayer1();
        void handOver (const std::string& peer);
        void takeOver();
        void openSongInLive();
        void revealSong();
        void saveAndShare();          // presses Save in Live; the save is then shared as usual
        void setAutoSave (bool);
        void setAutoSaveSeconds (int seconds);    // 0 = off
        void linkSong (const std::string& song, const juce::File& folder);
        void setAutoGet (bool);
        void trustAndLetIn (const std::string& peer);   // approve now and from now on
        void forgetTrusted();
        void continueLastSession();
        void jumpTo (const std::string& peer);          // your Live to their track and bar
        void dismissPluginProblems() { pluginProblems.clear(); }
        void openJoinedSongNow() { openJoinedNow = true; maybeOpenJoinedSong(); }
        void setLockTracks (bool);
        // Suggestions this computer can't get to Google go through a friend's Tutti.
        bool relaySuggestion (const Json& item);                       // false: nobody connected
        std::function<void (const Json& item)> onRelayedSuggestion;    // a friend's, to send on
        std::function<void (const std::string& id)> onRelayAccepted;   // a friend took ours
        // Sending logs with a suggestion asks everyone connected to send theirs too.
        void askFriendsForLogs (const std::string& note);
        std::function<void (const std::string& askedBy, const std::string& note)> onLogsRequested;
        double lastLogsRequest = -1e9;
        void undoMine();
        void sendMessage (const std::string& text);
        void pingMySpot();
        void jumpToSpot (const std::string& track, double time);
        void saveCompleteCopy();
        void dismissCopyOffer() { copyOfferMeta = nullptr; }
        void playTogether();
        void answerPlayTogether (bool join);
        void stopTogether();
        void setPlayTogetherMode (const std::string& mode);
        void makeIdea (const std::string& trackId);
        void makeIdeaOnSelectedTrack(); // the track selected in our Live
        void acceptIdea (const std::string& ideaTrack);
        void rejectIdea (const std::string& ideaTrack);
        void setIdentity (const std::string& name, int color);

        // --- save lane and versions (EngineVersions.cpp)
        void updateNow();                                // reload Live into the latest snapshot
        void labelVersion (const std::string& label);    // name the current version
        void restoreVersion (const std::string& id);     // Player 1: make an old version current
        void openVersionCopy (const std::string& id);    // open an old version as a separate copy
        void setBackupFolder (const juce::File& folder);

        EngineView view() const;
        const Session& session() const { return *sessionPtr; }
        Store& store() { return contentStore; }
        const juce::File& songFile() const { return currentSong; }
        const std::string& selfPeer() const { return self.peer; }
        juce::File dataDir() const { return options.dataDir; }

        // Hooks for the save lane / versions (EngineVersions.cpp) and tests.
        void notice (const std::string& text);
        void logLine (const std::string& text) { log (text); }  // tutti.log only
        void sendToLive (const Json& message);
        Json liveDoc (const Doc& doc) const;  // document with local audio paths, for the Remote Script
        double now() const;

    private:
        friend struct EngineFiles;

        // --- Session::Listener
        void send (const std::string& peer, const Json& message) override;
        void connectTo (const MemberInfo&) override;
        void liveUpdate (const LiveUpdate&) override;
        void fullResync() override;
        void sessionChanged() override;
        void joinRequested (const MemberInfo&) override;
        void player1Requested (const MemberInfo&) override;
        void player1Denied() override;
        void joined() override;
        void left (const std::string& reason) override;
        void appMessage (const std::string& peer, const Json& message) override;
        void log (const std::string&) override;

        // --- threads -> pump
        void post (std::function<void()> fn);

        // --- peers
        struct LinkState
        {
            std::shared_ptr<net::Link> link;
            std::string peer;          // after hello
            std::string addr;
            bool local = false;        // the Remote Script / Stand-in side
            std::string role;          // "peer", "live", "standin"
            std::string tag;           // chosen by whoever dialled; both ends learn it from the hello
            double openedAt = 0;
        };
        bool keepNewLink (const LinkState& existing, const LinkState& added, const std::string& peer) const;
        void closeLink (uint64_t linkId, const std::string& why); // close on purpose, ignore what's still in flight
        void restartTransfersFrom (const std::string& peer);
        void startServers();
        void discover();
        void connectPeer (const juce::String& host, int port);
        void adoptSocket (std::unique_ptr<juce::StreamingSocket>, bool outgoing, bool local, const juce::String& addr);
        void onFrame (uint64_t linkId, protocol::Frame frame);
        void onClosed (uint64_t linkId);
        void sendHello (LinkState&);
        void handlePeerHello (uint64_t linkId, const Json& hello);
        void broadcastStatus();
        Json helloMessage() const;
        void sendTo (uint64_t linkId, const Json& message);

        // --- Live (Remote Script)
        void handleLive (const Json& message);
        void bindLive();
        bool liveScriptOutdated() const;   // Live still runs an older Tutti script: restart Live
        void cancelStart (const std::string& why);
        void submitFromLive (Ops ops);
        void applyLocalAndSubmit (const Ops& ops);
        Ops toLive (const Ops& ops) const;
        Json toLive (const Json& reconcileItems) const;
        bool songOpenInLive();
        static void makeLiveProject (const juce::File& folder);
        bool liveIsBusy() const;     // playing or recording: don't reload the song now
        Json pendingReload;          // an update waiting for Live to stop
        void openInLiveAndWait (const juce::File&);

        // --- starting and joining
        void finishStart (const Json& captured);
        void requestSnapshot();
        void handleSnapshotRequest (const std::string& peer, const Json& message);
        void handleSnapshot (const std::string& peer, const Json& message);
        void maybeOpenJoinedSong();
        juce::File workspaceFor (const std::string& song) const;
        bool writeSongCopy (const juce::XmlElement& set, const juce::File& target, juce::String& error);

        // --- files (EngineFiles.cpp)
        void wantFile (const std::string& hash, bool previewFirst);
        void pumpTransfers();
        void handleFileMessage (const std::string& peer, const Json& message, const protocol::Frame* binary);
        void fileArrived (const std::string& hash, const std::string& kind);
        void serveChunks();
        void prepareLocalFile (const std::string& hash);

        // --- presence, play together, ideas
        void handlePresence (const std::string& peer, const Json& message);
        void handlePlay (const Json& message);
        std::string trackName (const std::string& trackId) const;
        double barOf (double beats) const;

        // --- save lane (EngineVersions.cpp)
        juce::File snapshotsDir() const;
        std::optional<Json> loadSnapshot (const std::string& id) const;
        void storeSnapshot (const Json& meta);
        void pollSave();
        void onSaved (const juce::File& saved);
        void sendSave (Json save);
        void handleSave (const std::string& from, const Json& save);
        void processSaves();
        void handleSnapshotNotice (const std::string& from, const Json& meta);
        void reloadInto (const Json& meta);
        std::unique_ptr<juce::XmlElement> localCopyOf (const Json& meta, const juce::File& folder, juce::String& error);
        void repairForLive (juce::XmlElement& set, Json& map);
        void backUp (const Json& meta);
        std::string memberName (const std::string& peer) const;

        // --- Tutti Stand-in (EngineStandIn.cpp)
        void handleStandIn (uint64_t linkId, const Json& message);
        void updateStandIns();
        std::string trackFingerprint (const Doc& doc, const std::string& trackId, double beforePos) const;
        const std::string* standInDevice (const Doc& doc, double link) const;

        // --- settings
        void loadSettings();
        void saveSettings() const;

        EngineOptions options;
        MemberInfo self;
        std::unique_ptr<Session> sessionPtr;
        Store contentStore;

        std::mutex queueLock;
        std::deque<std::function<void()>> queue;

        net::Server peerServer, localServer;
        std::map<uint64_t, LinkState> links;
        std::map<std::string, uint64_t> peerLinks; // peer id -> link
        uint64_t nextLinkId = 1;
        uint64_t liveLink = 0;
        std::map<juce::String, double> dialing;    // host:port -> when we last tried
        std::map<std::string, Json> peerHellos;    // peer id -> last hello (for discovery)
        std::optional<tailscale::Status> tailscaleStatus;
        bool tailscaleInstalled = false;
        std::string lastTailscaleProblem;
        std::set<std::string> knownPeers;          // Tailscale addresses of friends we've met
        double lastDiscovery = -1e9;
        bool discovering = false;

        // Live
        Json liveHello;
        bool liveBound = false;
        std::string liveStatus = "Live isn't connected";
        double lastBindAttempt = -1e9;
        std::set<std::string> stale;
        void noteSaveNeeded (const Ops&);
        std::vector<std::string> mySaveNeeded;
        std::vector<std::string> myPluginChanges;   // plugins whose settings I changed since my last save
        double pluginChangedAt = 0, lastAutoSaveTry = 0;
        bool autoSave = true, saveNeedsPermission = false, permissionNoticeShown = false;
        void autoSaveIfDue();
        void autoGetIfDue();
        void autoRejoinIfDue();
        void trackMembers();
        void addActivity (const std::string& text);
        void checkPlugins (const juce::XmlElement& set);
        // round 3
        std::string trackOf (const Doc& doc, const std::string& id) const;
        int lastSaveKeyResult = 0;
        std::string audioWaitFor;   // the update waiting for its audio files, and since when
        double audioWaitSince = 0, audioCheckedAt = 0;
                bool blockedMassDelete (Ops& ops);      // big or just-after-opening deletions: not shared, put back
        double liveBoundAt = -1000.0, massDeleteWindowStart = 0, lastMassDeleteNotice = -1000.0;
        int removedTracksInWindow = 0, removedInWindow = 0;
                bool blockedByLock (Ops& ops);          // removes edits to tracks others are on; puts Live back
        void recordUndo (const Ops& ops);       // before submitting my own edits
        void addMessage (const std::string& who, const std::string& text, const std::string& track, double time);
        void writeCompleteCopy (const Json& meta, const juce::File& dir, const juce::String& name, bool reveal);
        std::vector<std::string> buildPluginTable() const;
        bool lockTracks = false, sessionLock = false;
        bool editedSinceSave = false;
        std::set<std::string> handledSnapshots;
        bool openJoinedNow = false;              // "Open with what's here" while joining
        // Progress of file transfers, for the progress bars.
        struct Flow
        {
            int64_t total = 0, done = 0;
            double lastProgress = 0;
            std::deque<std::pair<double, int64_t>> samples;  // (time, done) for the speed
            void add (int64_t bytes, double t);
            EngineView::Transfer view (double t, const std::string& who) const;
        };
        Flow downloads, uploads;
        // One song, one history: versions are kept per song, not per session.
        std::string currentSongId;
        std::string songIdFor (const juce::File& folder, const std::string& known = {});
        // "This is my copy of the same song": a joiner's own project folder for a song.
        std::map<std::string, juce::File> linkedFolders;  // song name -> folder
        juce::File alternateSong (const juce::File& current) const; // the other file updates load into
        bool isLinkedFolder (const juce::File& folder) const;
        // Saving safety
        int autoSaveSeconds = 60;                // 0: Tutti never saves by itself
        double lastAutoSaveAt = 0, saveDialogCheckAt = 0;
        bool noAutoSaveThisSession = false;      // Live showed a Save dialog: stop saving for the person
        int pressSave (bool bringToFront);
        double lastLockNotice = 0;
        struct UndoStep
        {
            double at = 0;
            Ops inverse;                                     // run in order to undo
            std::vector<std::pair<std::string, Json>> mine;  // (id, props I set): skip if changed since
        };
        std::deque<UndoStep> undoStack;
        struct MessageEntry
        {
            juce::Time when;
            std::string who, text, track;
            double time = 0;
        };
        std::deque<MessageEntry> messageLog;
        Json copyOfferMeta;                      // the last version of the session we just left
        mutable juce::int64 pluginTableStamp = 0;
        mutable std::vector<als::PluginRef> songPlugins;
        bool autoGet = true;
        double updateSeenAt = 0, lastRejoinTry = 0;
        std::deque<std::pair<juce::Time, std::string>> activityLog;
        std::vector<std::string> pluginProblems;
        std::map<std::string, std::string> trustedPeers;   // peer id -> name
        std::map<std::string, std::string> knownMembers;   // for "joined" / "left" lines
        std::string lastSessionId, lastHost, lastSong;     // to rejoin or continue
        juce::File lastSongFile;
        bool rejoinWanted = false;
        std::map<std::string, std::pair<std::string, std::vector<std::string>>> othersSaveNeeded; // peer -> name, what
        std::deque<Json> pendingLocalBatches; // waiting for audio files to be hashed

        // Session song
        juce::File currentSong;
        std::string currentSongName;
        Json currentMap, currentNotes;
        std::string currentSnapshot;
        std::string startStatus;
        juce::File pendingStartSource;
        juce::File pendingStartCopy;
        bool waitingForCapture = false;
        double captureSentAt = 0;          // when we asked Live to read the song
        // Opening a song: Live must actually load it (its script reports a new "doc") before we
        // read or bind, or we'd bind whatever Set was already open (often an Untitled one).
        std::string docAtOpen;
        double openedAt = 0;
        double lastJoinCheck = 0;
        double lastPumpAt = 0;                       // a long gap means Tutti was paused
        std::map<std::string, bool> lastOnline;      // member -> online, to log changes
        std::map<std::string, int> tailscaleOnline;  // ip -> 1 online, 2 offline (for the log)
        bool strictMatchLogged = false;
        double snapshotRequestedAt = 0;    // when we last asked Player 1 for the song (joining)
        int bindFailures = 0;
        bool joinedWaitingForSong = false;
        Json joinSnapshot;

        // Files
        struct Transfer
        {
            std::string hash, kind;   // kind: "preview" or "full"
            std::vector<std::string> tried;
            std::string from;
            int64_t received = 0, total = -1;
            double started = 0, retryAt = 0;
            int retries = 0;
            double lastProgress = 0;  // when a chunk last arrived (or the request was sent)
            bool active = false;
            bool first = false;             // the song file itself: before any audio
            int64_t expected = 0;           // bytes counted in the download progress
        };
        std::map<std::string, Transfer> transfers; // key: hash + ":" + kind
        struct Outgoing
        {
            uint64_t link = 0;
            std::string hash, kind;
            juce::File file;
            int64_t offset = 0, total = 0;
            Json meta;
        };
        std::deque<Outgoing> serving;
        std::set<std::string> preparing; // hashes or paths being hashed/previewed in the background
        std::map<std::string, std::string> pathHashes; // local file path -> hash, once hashed

        // Presence and play together
        struct Presence
        {
            std::string track, clip;
            double time = 0;
            bool playing = false, recording = false;
        };
        std::map<std::string, Presence> presence;
        double lastPresenceSent = 0;
        Json pendingPresence;
        std::string playMode = "ask";
        Json playRequest;
        double playRequestAt = 0;
        bool joinedPlay = false;

        std::deque<std::string> notices;
        double lastTick = 0;
        double lastLinkCheck = 0;

        // Stand-ins: local plugin links and what we last told each one
        struct StandIn
        {
            double link = -1;
            std::string sent;
        };
        std::map<uint64_t, StandIn> standIns;
        double lastStandInUpdate = 0;

        // Save lane
        juce::int64 songStamp = 0;        // size ^ mtime of the session song we last saw
        juce::Time songFolderSeen;        // newest .als in the session folder we've looked at
        std::map<std::string, juce::int64> tuttiWrote; // song files Tutti itself wrote (path -> stamp)
        double songChangedAt = 0;
        juce::int64 ignoreStamp = 0;      // our own writes to the song file
        double lastSavePoll = 0;
        Json pendingSave;                 // waiting for the Remote Script's structure map
        int structureRequest = 0;
        std::deque<std::pair<std::string, Json>> saveQueue; // Player 1: saves to merge, in order
        std::string latestSnapshot;       // newest snapshot we know about
        std::string updateBy;
        bool reloadWhenMerged = false;    // our save is being merged: reload when it comes back
        bool reloading = false;
        juce::File backupFolder;
    };
}
