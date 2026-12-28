---- MODULE History ----
EXTENDS Naturals

CONSTANTS Actors, MaxVersion, NonAtomic

Kinds == {"patch", "delete", "restore"}

VARIABLES version, deleted, lineCount, phase, seen, kind

vars == <<version, deleted, lineCount, phase, seen, kind>>

TypeOK ==
  /\ version \in 1..MaxVersion
  /\ deleted \in BOOLEAN
  /\ lineCount \in [1..MaxVersion -> Nat]
  /\ phase \in [Actors -> {"idle", "read", "lined"}]
  /\ seen \in [Actors -> 0..MaxVersion]
  /\ kind \in [Actors -> Kinds \cup {"none"}]

Init ==
  /\ version = 1
  /\ deleted = FALSE
  /\ lineCount = [v \in 1..MaxVersion |-> 0]
  /\ phase = [a \in Actors |-> "idle"]
  /\ seen = [a \in Actors |-> 0]
  /\ kind = [a \in Actors |-> "none"]

RouteAccepts(k) ==
  CASE k = "patch" -> ~deleted
    [] k = "delete" -> ~deleted
    [] k = "restore" -> deleted

BatchCondition(a) ==
  /\ version = seen[a]
  /\ CASE kind[a] = "patch" -> TRUE
       [] kind[a] = "delete" -> ~deleted
       [] kind[a] = "restore" -> deleted

Landed(a) ==
  /\ version' = version + 1
  /\ deleted' = CASE kind[a] = "patch" -> deleted
                  [] kind[a] = "delete" -> TRUE
                  [] kind[a] = "restore" -> FALSE

WriteHistoryLine(a) == lineCount' = [lineCount EXCEPT ![seen[a]] = @ + 1]

Done(a) ==
  /\ phase' = [phase EXCEPT ![a] = "idle"]
  /\ seen' = [seen EXCEPT ![a] = 0]
  /\ kind' = [kind EXCEPT ![a] = "none"]

Read(a, k) ==
  /\ phase[a] = "idle"
  /\ version < MaxVersion
  /\ RouteAccepts(k)
  /\ phase' = [phase EXCEPT ![a] = "read"]
  /\ seen' = [seen EXCEPT ![a] = version]
  /\ kind' = [kind EXCEPT ![a] = k]
  /\ UNCHANGED <<version, deleted, lineCount>>

Batch(a) ==
  /\ ~NonAtomic
  /\ phase[a] = "read"
  /\ IF BatchCondition(a)
       THEN WriteHistoryLine(a) /\ Landed(a)
       ELSE UNCHANGED <<version, deleted, lineCount>>
  /\ Done(a)

LineStatement(a) ==
  /\ NonAtomic
  /\ phase[a] = "read"
  /\ IF BatchCondition(a) THEN WriteHistoryLine(a) ELSE UNCHANGED lineCount
  /\ phase' = [phase EXCEPT ![a] = "lined"]
  /\ UNCHANGED <<version, deleted, seen, kind>>

ChangeStatement(a) ==
  /\ NonAtomic
  /\ phase[a] = "lined"
  /\ IF BatchCondition(a) THEN Landed(a) ELSE UNCHANGED <<version, deleted>>
  /\ UNCHANGED lineCount
  /\ Done(a)

GiveUp(a) ==
  /\ phase[a] = "read"
  /\ Done(a)
  /\ UNCHANGED <<version, deleted, lineCount>>

Next ==
  \E a \in Actors :
    \/ \E k \in Kinds : Read(a, k)
    \/ Batch(a)
    \/ LineStatement(a)
    \/ ChangeStatement(a)
    \/ GiveUp(a)

Spec == Init /\ [][Next]_vars

NoWriteHalfDone == \A a \in Actors : phase[a] # "lined"

OneLinePerLandedChange ==
  NoWriteHalfDone => \A v \in 1..MaxVersion : lineCount[v] = IF v < version THEN 1 ELSE 0

VersionsOnlyGrow == [][version' >= version]_vars
====
