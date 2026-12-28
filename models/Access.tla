---- MODULE Access ----
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Users, Orgs, EventNos, Roles, Unchecked

None == "none"
AllRoles == {"admin", "manager", "coordinator", "door", "client"}
Acts == {"guest.read", "guest.update", "people.edit", "event.create", "member.manage", "seating.place", "arrival.mark", "report.read"}
Grants ==
  [admin |-> Acts,
   manager |-> Acts \ {"member.manage"},
   coordinator |-> {"guest.read", "guest.update", "arrival.mark", "report.read"},
   door |-> {"arrival.mark"},
   client |-> {"report.read"}]
OrgWide == {"people.edit"}
Narrowable == AllRoles \ {"admin"}
PlatformRoles == {"owner", "support"}
PlatformActs == {"console.open", "org.list", "org.create", "support.inbox", "support.reply", "whatsapp.platform"}
PlatformGrants == [owner |-> PlatformActs, support |-> {"console.open", "support.inbox", "support.reply"}]

Events == Orgs \X EventNos
OrgOf(e) == e[1]
EventsOf(o) == {e \in Events : OrgOf(e) = o}
EventStates == {"unmade", "live", "deleted", "purged"}

VARIABLES role, limited, assigned, evState, active, granted, invitation

vars == <<role, limited, assigned, evState, active, granted, invitation>>

NoInvitation == [role |-> None]
Invitations == {NoInvitation} \cup [role : Roles, limit : BOOLEAN, events : SUBSET Events]

TypeOK ==
  /\ role \in [Users -> [Orgs -> Roles \cup {None}]]
  /\ limited \in [Users -> [Orgs -> BOOLEAN]]
  /\ assigned \in [Users -> [Orgs -> SUBSET Events]]
  /\ granted \in [Users -> [Orgs -> SUBSET Events]]
  /\ evState \in [Events -> EventStates]
  /\ active \in [Users -> Orgs \cup {None}]
  /\ invitation \in [Users -> [Orgs -> Invitations]]

Init ==
  /\ role = [u \in Users |-> [o \in Orgs |-> None]]
  /\ limited = [u \in Users |-> [o \in Orgs |-> FALSE]]
  /\ assigned = [u \in Users |-> [o \in Orgs |-> {}]]
  /\ granted = [u \in Users |-> [o \in Orgs |-> {}]]
  /\ evState = [e \in Events |-> "unmade"]
  /\ active = [u \in Users |-> None]
  /\ invitation = [u \in Users |-> [o \in Orgs |-> NoInvitation]]

Member(u, o) == role[u][o] # None
MemberOrgs(u) == {o \in Orgs : Member(u, o)}
SessionOrgs(u) == IF active[u] \in MemberOrgs(u) THEN {active[u]} ELSE MemberOrgs(u)
Narrowed(u, o) == role[u][o] \in Narrowable /\ limited[u][o]
Reaches(u, o, e) == ~Narrowed(u, o) \/ e \in assigned[u][o]
CanWithin(u, o, a) == a \in Grants[role[u][o]] /\ (~Narrowed(u, o) \/ a \notin OrgWide)
Existing(o) == {e \in EventsOf(o) : evState[e] \in {"live", "deleted"}}
Deleted(o) == {e \in EventsOf(o) : evState[e] = "deleted"}
Live(o) == {e \in EventsOf(o) : evState[e] = "live"}

CodeAllows(u, e, a) ==
  \E o \in SessionOrgs(u) :
    /\ ("org" \in Unchecked \/ OrgOf(e) = o)
    /\ ("live" \in Unchecked \/ evState[e] = "live")
    /\ ("reach" \in Unchecked \/ Reaches(u, o, e))
    /\ CanWithin(u, o, a)

Intended(u, e, a) ==
  LET o == OrgOf(e) IN
    /\ Member(u, o)
    /\ evState[e] = "live"
    /\ a \in Grants[role[u][o]]
    /\ Narrowed(u, o) => e \in granted[u][o] /\ a \notin OrgWide

Forget(u, o) ==
  /\ limited' = [limited EXCEPT ![u][o] = FALSE]
  /\ assigned' = [assigned EXCEPT ![u][o] = {}]
  /\ granted' = [granted EXCEPT ![u][o] = {}]

InviteMember(u, o, r, limit, S) ==
  /\ ~Member(u, o)
  /\ limit => r \in Narrowable /\ S \subseteq Live(o)
  /\ ~limit => S = {}
  /\ invitation' = [invitation EXCEPT ![u][o] = [role |-> r, limit |-> limit, events |-> S]]
  /\ UNCHANGED <<role, limited, assigned, granted, evState, active>>

AcceptInvitation(u, o) ==
  /\ invitation[u][o] # NoInvitation
  /\ ~Member(u, o)
  /\ LET inv == invitation[u][o] IN
       /\ role' = [role EXCEPT ![u][o] = inv.role]
       /\ IF inv.limit
            THEN /\ limited' = [limited EXCEPT ![u][o] = TRUE]
                 /\ assigned' = [assigned EXCEPT ![u][o] = inv.events \cap Existing(o)]
                 /\ granted' = [granted EXCEPT ![u][o] = inv.events]
            ELSE Forget(u, o)
  /\ invitation' = [invitation EXCEPT ![u][o] = NoInvitation]
  /\ UNCHANGED <<evState, active>>

ChangeRole(u, o, r) ==
  /\ Member(u, o)
  /\ role' = [role EXCEPT ![u][o] = r]
  /\ UNCHANGED <<limited, assigned, granted, evState, active, invitation>>

ClearLimitAfterRoleChange(u, o) ==
  /\ role[u][o] \notin Narrowable
  /\ limited[u][o] \/ assigned[u][o] # {}
  /\ Forget(u, o)
  /\ UNCHANGED <<role, evState, active, invitation>>

RemoveMember(u, o) ==
  /\ Member(u, o)
  /\ role' = [role EXCEPT ![u][o] = None]
  /\ UNCHANGED <<limited, assigned, granted, evState, active, invitation>>

NarrowToEvents(u, o, S) ==
  /\ role[u][o] \in Narrowable
  /\ S \subseteq Live(o)
  /\ limited' = [limited EXCEPT ![u][o] = TRUE]
  /\ assigned' = [assigned EXCEPT ![u][o] = S \cup (@ \cap Deleted(o))]
  /\ granted' = [granted EXCEPT ![u][o] = S \cup (@ \cap Deleted(o))]
  /\ UNCHANGED <<role, evState, active, invitation>>

WidenToAllEvents(u, o) ==
  /\ Member(u, o)
  /\ Forget(u, o)
  /\ UNCHANGED <<role, evState, active, invitation>>

CreateEvent(u, e) ==
  /\ evState[e] = "unmade"
  /\ \E o \in SessionOrgs(u) :
       /\ OrgOf(e) = o
       /\ CanWithin(u, o, "event.create")
       /\ evState' = [evState EXCEPT ![e] = "live"]
       /\ IF Narrowed(u, o)
            THEN /\ assigned' = [assigned EXCEPT ![u][o] = @ \cup {e}]
                 /\ granted' = [granted EXCEPT ![u][o] = @ \cup {e}]
            ELSE UNCHANGED <<assigned, granted>>
  /\ UNCHANGED <<role, limited, active, invitation>>

DeleteEvent(e) ==
  /\ evState[e] = "live"
  /\ evState' = [evState EXCEPT ![e] = "deleted"]
  /\ UNCHANGED <<role, limited, assigned, granted, active, invitation>>

RestoreEvent(e) ==
  /\ evState[e] = "deleted"
  /\ evState' = [evState EXCEPT ![e] = "live"]
  /\ UNCHANGED <<role, limited, assigned, granted, active, invitation>>

PurgeEvent(e) ==
  /\ evState[e] = "deleted"
  /\ evState' = [evState EXCEPT ![e] = "purged"]
  /\ assigned' = [u \in Users |-> [o \in Orgs |-> assigned[u][o] \ {e}]]
  /\ UNCHANGED <<role, limited, granted, active, invitation>>

SwitchOrganisation(u, o) ==
  /\ active' = [active EXCEPT ![u] = o]
  /\ UNCHANGED <<role, limited, assigned, granted, evState, invitation>>

Next ==
  \/ \E u \in Users, o \in Orgs :
       \/ \E r \in Roles, limit \in BOOLEAN, S \in SUBSET EventsOf(o) : InviteMember(u, o, r, limit, S)
       \/ AcceptInvitation(u, o)
       \/ \E r \in Roles : ChangeRole(u, o, r)
       \/ ClearLimitAfterRoleChange(u, o)
       \/ RemoveMember(u, o)
       \/ \E S \in SUBSET EventsOf(o) : NarrowToEvents(u, o, S)
       \/ WidenToAllEvents(u, o)
       \/ SwitchOrganisation(u, o)
  \/ \E u \in Users, e \in Events : CreateEvent(u, e)
  \/ \E e \in Events : DeleteEvent(e) \/ RestoreEvent(e) \/ PurgeEvent(e)

Spec == Init /\ [][Next]_vars

NoRequestBeyondAccess == \A u \in Users, e \in Events, a \in Acts : CodeAllows(u, e, a) => Intended(u, e, a)

AssignedOnlyWhatWasGranted == \A u \in Users, o \in Orgs : assigned[u][o] \subseteq granted[u][o] \cap EventsOf(o)

AdminsNeverNarrowed == \A u \in Users, o \in Orgs : role[u][o] = "admin" => \A e \in EventsOf(o) : Reaches(u, o, e)

PlatformReadsNoGuest == \A p \in PlatformRoles : PlatformGrants[p] \cap Acts = {}

Symmetry == Permutations(EventNos)
====
