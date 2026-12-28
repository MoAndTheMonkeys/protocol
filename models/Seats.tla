---- MODULE Seats ----
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS Guests, Actors, Cap, Labels, MaxParty, MaxVersion, Numbered, Unchecked

NoRequest == [g |-> "none"]

VARIABLES party, declined, row, pending, overAgreed

vars == <<party, declined, row, pending, overAgreed>>

RECURSIVE SumOver(_, _)
SumOver(S, f) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + SumOver(S \ {x}, f)

Min(a, b) == IF a < b THEN a ELSE b
Max(a, b) == IF a > b THEN a ELSE b

Placed == {g \in Guests : row[g].live}
Others(g) == Placed \ {g}
HeldBy(S) == SumOver(S, party)
HeldIn(p, r) == SumOver({g \in Guests : r[g].live}, p)
Held == HeldIn(party, row)
LabelsOf(S) == UNION {row[h].seats : h \in S}

Rows == [exists : BOOLEAN, ver : 0..MaxVersion, live : BOOLEAN, seats : SUBSET Labels]
Requests == {NoRequest} \cup
  [g : Guests, existed : BOOLEAN, ver : 0..MaxVersion, live : BOOLEAN, party : 1..MaxParty,
   seats : SUBSET Labels, allowOver : BOOLEAN, checkFit : BOOLEAN]

TypeOK ==
  /\ party \in [Guests -> 1..MaxParty]
  /\ declined \in [Guests -> BOOLEAN]
  /\ row \in [Guests -> Rows]
  /\ pending \in [Actors -> Requests]
  /\ overAgreed \in BOOLEAN

Init ==
  /\ party \in [Guests -> 1..MaxParty]
  /\ declined = [g \in Guests |-> FALSE]
  /\ row = [g \in Guests |-> [exists |-> FALSE, ver |-> 0, live |-> FALSE, seats |-> {}]]
  /\ pending = [a \in Actors |-> NoRequest]
  /\ overAgreed = FALSE

KeepOverAgreed(agreed) == overAgreed' = (HeldIn(party', row') > Cap /\ agreed)

PlanSeats(g, partial) ==
  IF ~Numbered THEN {{}} ELSE
  LET free == Labels \ LabelsOf(Others(g))
      want == IF partial THEN Min(party[g], Cardinality(free)) ELSE party[g]
  IN {S \in SUBSET free : Cardinality(S) = want}

Plan(a, g, allowOver) ==
  /\ pending[a] = NoRequest
  /\ ~declined[g]
  /\ row[g].ver < MaxVersion
  /\ LET need == party[g]
         over == Max(0, HeldBy(Others(g)) + need - Cap)
         alreadyHere == IF ~row[g].live THEN 0 ELSE IF Numbered THEN Min(need, Cardinality(row[g].seats)) ELSE need
     IN /\ over = 0 \/ allowOver \/ alreadyHere >= need
        /\ \E S \in PlanSeats(g, over > 0) :
             /\ ~Numbered \/ S # {} \/ (over > 0 /\ ~(row[g].live /\ row[g].seats # {}))
             /\ pending' = [pending EXCEPT ![a] =
                  [g |-> g, existed |-> row[g].exists, ver |-> row[g].ver, live |-> row[g].live,
                   party |-> need, seats |-> S, allowOver |-> allowOver,
                   checkFit |-> ~allowOver /\ over = 0]]
  /\ UNCHANGED <<party, declined, row, overAgreed>>

Batch(a) ==
  /\ pending[a] # NoRequest
  /\ LET p == pending[a]
         g == p.g
         at == IF p.existed THEN row[g].exists /\ row[g].ver = p.ver /\ row[g].live = p.live ELSE ~row[g].exists
         partyAsRead == party[g] = p.party /\ ~declined[g]
         fits == HeldBy(Others(g)) + p.party <= Cap
         seatsFree == p.seats = {} \/ p.seats \cap LabelsOf(Others(g)) = {}
         Holds(name, check) == name \in Unchecked \/ check
     IN IF /\ Holds("at", at)
           /\ Holds("partyAsRead", partyAsRead)
           /\ Holds("fits", p.checkFit => fits)
           /\ Holds("seatsFree", seatsFree)
          THEN /\ UNCHANGED <<party, declined>>
               /\ row' = [row EXCEPT ![g] = [exists |-> TRUE, ver |-> p.ver + 1, live |-> TRUE, seats |-> p.seats]]
               /\ KeepOverAgreed(overAgreed \/ p.allowOver)
          ELSE UNCHANGED <<party, declined, row, overAgreed>>
  /\ pending' = [pending EXCEPT ![a] = NoRequest]

Unplace(g) ==
  /\ row[g].live
  /\ row[g].ver < MaxVersion
  /\ row' = [row EXCEPT ![g].live = FALSE, ![g].ver = @ + 1]
  /\ UNCHANGED <<party, declined, pending>>
  /\ KeepOverAgreed(overAgreed)

GrowParty(g) ==
  /\ party[g] < MaxParty
  /\ party' = [party EXCEPT ![g] = @ + 1]
  /\ UNCHANGED <<declined, row, pending>>
  /\ KeepOverAgreed(overAgreed \/ row[g].live)

ShrinkParty(g) ==
  /\ party[g] > 1
  /\ row[g].ver < MaxVersion
  /\ party' = [party EXCEPT ![g] = @ - 1]
  /\ IF row[g].live /\ Cardinality(row[g].seats) > party'[g]
       THEN \E S \in SUBSET row[g].seats :
              /\ Cardinality(S) = party'[g]
              /\ row' = [row EXCEPT ![g].seats = S, ![g].ver = @ + 1]
       ELSE UNCHANGED row
  /\ UNCHANGED <<declined, pending>>
  /\ KeepOverAgreed(overAgreed)

Decline(g) ==
  /\ declined' = [declined EXCEPT ![g] = ~@]
  /\ UNCHANGED <<party, row, pending, overAgreed>>

GiveUp(a) ==
  /\ pending[a] # NoRequest
  /\ pending' = [pending EXCEPT ![a] = NoRequest]
  /\ UNCHANGED <<party, declined, row, overAgreed>>

Next ==
  \/ \E a \in Actors, g \in Guests, allowOver \in BOOLEAN : Plan(a, g, allowOver)
  \/ \E a \in Actors : Batch(a) \/ GiveUp(a)
  \/ \E g \in Guests : Unplace(g) \/ GrowParty(g) \/ ShrinkParty(g) \/ Decline(g)

Spec == Init /\ [][Next]_vars

NoSeatGivenTwice == \A g, h \in Placed : g # h => row[g].seats \cap row[h].seats = {}

SeatsWithinParty == \A g \in Placed : Cardinality(row[g].seats) <= party[g]

ZoneNotOverUnlessAgreed == Held <= Cap \/ overAgreed

Symmetry == Permutations(Guests) \cup Permutations(Actors) \cup Permutations(Labels)

VersionsOnlyGrow == [][\A g \in Guests : row'[g].ver >= row[g].ver]_vars
====
