import Rondo.Core

namespace Rondo

/-!
Machine-checked invariants for the Project Rondo ordering core:
1. Normal forward transitions advance strictly one stage along
   waiting_payment -> making -> waiting_counter -> ready_pickup -> completed.
2. Unpaid orders (waiting_payment) never appear in kitchen A or B queues.
3. Every order total equals the exact sum of unitPrice * qty across its items.
4. Expected cash equals openingCash + paidOrdersTotal across all paid orders.
5. Replaying an action with the same actionId and matching payload preserves
   DomainState identically and returns the original result; a conflicting payload
   with the same actionId is rejected.
-/

theorem eq_of_not_ne {α : Type} [DecidableEq α] {a b : α} (h : ¬ a ≠ b) : a = b :=
  match decEq a b with
  | isTrue heq => heq
  | isFalse hne => absurd hne h

theorem findOrder_mem {orders : List Order} {id : String} {o : Order}
    (h : findOrder orders id = some o) : o ∈ orders ∧ o.id = id := by
  induction orders with
  | nil => simp [findOrder] at h
  | cons hd tl ih =>
    simp only [findOrder] at h
    split at h
    · rename_i heq
      injection h with hval
      subst hval
      exact ⟨List.Mem.head tl, heq⟩
    · have hrec := ih h
      exact ⟨List.Mem.tail hd hrec.1, hrec.2⟩

theorem findOrder_upsertOrder_self (orders : List Order) (o : Order) :
    findOrder (upsertOrder orders o) o.id = some o := by
  induction orders with
  | nil => simp [upsertOrder, findOrder]
  | cons hd tl ih =>
    simp only [upsertOrder]
    split
    · simp [findOrder]
    · rename_i hne
      simp [findOrder, hne, ih]

theorem mem_upsertOrder {orders : List Order} {order x : Order}
    (h : x ∈ upsertOrder orders order) : x = order ∨ x ∈ orders := by
  induction orders with
  | nil =>
    simp [upsertOrder] at h
    exact Or.inl h
  | cons o rest ih =>
    simp only [upsertOrder] at h
    split at h
    · cases h with
      | head => exact Or.inl rfl
      | tail _ hrest => exact Or.inr (List.Mem.tail o hrest)
    · cases h with
      | head => exact Or.inr (List.Mem.head rest)
      | tail _ hrest =>
        cases ih hrest with
        | inl heq => exact Or.inl heq
        | inr hmem => exact Or.inr (List.Mem.tail o hmem)

/-! ## Property 1: Forward-only normal transitions -/

def ForwardAction.targetOrderId : ForwardAction → String
  | .pay orderId => orderId
  | .kitchenComplete orderId _ => orderId
  | .confirm orderId => orderId
  | .complete orderId => orderId

theorem payOrder_advances_one_step (state nextState : DomainState) (orderId : String)
    (now : Nat) (res : ActionResult) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hstep : execPayOrder state orderId now = .ok (nextState, res)) :
    ∃ o', findOrder nextState.orders orderId = some o' ∧
      o.status = .waiting_payment ∧
      o'.status = .making ∧
      o'.status.rank = o.status.rank + 1 := by
  unfold execPayOrder at hstep
  rw [hfind] at hstep
  dsimp only at hstep
  split at hstep
  · cases hstep
  · rename_i hne
    have hwait : o.status = .waiting_payment := eq_of_not_ne hne
    split at hstep
    · cases hstep
    · cases hroute : routeItems state.menu o.items with
      | error e => rw [hroute] at hstep; cases hstep
      | ok routed =>
        rw [hroute] at hstep
        cases routed with
        | mk routedItems flags =>
          cases flags with
          | mk hasA hasB =>
            dsimp only at hstep
            injection hstep with hpair
            injection hpair with hst _
            subst hst
            have hoid : o.id = orderId := (findOrder_mem hfind).2
            refine ⟨{ o with
              status := .making
              pickupCode := some (toString state.counters.nextPickupCode)
              paidAt := some now
              items := routedItems
              kitchenStatus :=
                { kitchenA := { required := hasA, done := false, doneAt := none }
                  kitchenB := { required := hasB, done := false, doneAt := none } } },
              ?_, hwait, rfl, ?_⟩
            · rw [← hoid]
              exact findOrder_upsertOrder_self state.orders _
            · rw [hwait]
              rfl

theorem kitchenComplete_stays_making_or_advances_one_step
    (state nextState : DomainState) (orderId : String) (k : Kitchen)
    (now : Nat) (res : ActionResult) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hstep : execKitchenComplete state orderId k now = .ok (nextState, res)) :
    ∃ o', findOrder nextState.orders orderId = some o' ∧
      o.status = .making ∧
      (o'.status = .making ∨ o'.status = .waiting_counter) ∧
      o.status.rank ≤ o'.status.rank ∧
      o'.status.rank ≤ o.status.rank + 1 ∧
      (o'.status ≠ o.status → o'.status.rank = o.status.rank + 1) := by
  unfold execKitchenComplete at hstep
  rw [hfind] at hstep
  dsimp only at hstep
  split at hstep
  · cases hstep
  · rename_i hne
    have hmaking : o.status = .making := eq_of_not_ne hne
    split at hstep
    · cases hstep
    · split at hstep
      · cases hstep
      · try dsimp only at hstep
        injection hstep with hpair
        injection hpair with hst _
        subst hst
        have hoid : o.id = orderId := (findOrder_mem hfind).2
        refine ⟨{ o with
          kitchenStatus := o.kitchenStatus.markDone k now
          status := if (o.kitchenStatus.markDone k now).allDone then .waiting_counter else .making
          waitingCounterAt := if (o.kitchenStatus.markDone k now).allDone then some now else o.waitingCounterAt },
          ?_, hmaking, ?_, ?_, ?_, ?_⟩
        · rw [← hoid]
          exact findOrder_upsertOrder_self state.orders _
        · cases (o.kitchenStatus.markDone k now).allDone <;> simp
        · rw [hmaking]
          cases (o.kitchenStatus.markDone k now).allDone <;> simp [OrderStatus.rank]
        · rw [hmaking]
          cases (o.kitchenStatus.markDone k now).allDone <;> simp [OrderStatus.rank]
        · rw [hmaking]
          cases (o.kitchenStatus.markDone k now).allDone <;> simp [OrderStatus.rank]

theorem confirmOrder_advances_one_step (state nextState : DomainState) (orderId : String)
    (now : Nat) (res : ActionResult) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hstep : execConfirmOrder state orderId now = .ok (nextState, res)) :
    ∃ o', findOrder nextState.orders orderId = some o' ∧
      o.status = .waiting_counter ∧
      o'.status = .ready_pickup ∧
      o'.status.rank = o.status.rank + 1 := by
  unfold execConfirmOrder at hstep
  rw [hfind] at hstep
  dsimp only at hstep
  split at hstep
  · cases hstep
  · rename_i hne
    have hwc : o.status = .waiting_counter := eq_of_not_ne hne
    injection hstep with hpair
    injection hpair with hst _
    subst hst
    have hoid : o.id = orderId := (findOrder_mem hfind).2
    refine ⟨{ o with status := .ready_pickup, counterConfirmedAt := some now }, ?_, hwc, rfl, ?_⟩
    · rw [← hoid]
      exact findOrder_upsertOrder_self state.orders _
    · rw [hwc]
      rfl

theorem completeOrder_advances_one_step (state nextState : DomainState) (orderId : String)
    (now : Nat) (res : ActionResult) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hstep : execCompleteOrder state orderId now = .ok (nextState, res)) :
    ∃ o', findOrder nextState.orders orderId = some o' ∧
      o.status = .ready_pickup ∧
      o'.status = .completed ∧
      o'.status.rank = o.status.rank + 1 := by
  unfold execCompleteOrder at hstep
  rw [hfind] at hstep
  dsimp only at hstep
  split at hstep
  · cases hstep
  · rename_i hne
    have hrp : o.status = .ready_pickup := eq_of_not_ne hne
    injection hstep with hpair
    injection hpair with hst _
    subst hst
    have hoid : o.id = orderId := (findOrder_mem hfind).2
    refine ⟨{ o with status := .completed, completedAt := some now }, ?_, hrp, rfl, ?_⟩
    · rw [← hoid]
      exact findOrder_upsertOrder_self state.orders _
    · rw [hrp]
      rfl

theorem stepForward_monotone_and_at_most_one_step
    (state nextState : DomainState) (fa : ForwardAction)
    (now : Nat) (res : ActionResult) (o : Order)
    (hfind : findOrder state.orders fa.targetOrderId = some o)
    (hstep : stepForward state fa now = .ok (nextState, res)) :
    ∃ o', findOrder nextState.orders fa.targetOrderId = some o' ∧
      o.status.rank ≤ o'.status.rank ∧
      o'.status.rank ≤ o.status.rank + 1 ∧
      (o'.status ≠ o.status → o'.status.rank = o.status.rank + 1) := by
  cases fa with
  | pay orderId =>
    have ⟨o', hfind', _, _, hrank⟩ :=
      payOrder_advances_one_step state nextState orderId now res o hfind hstep
    exact ⟨o', hfind', by omega, by omega, fun _ => hrank⟩
  | kitchenComplete orderId k =>
    have ⟨o', hfind', _, _, hle, hub, hstrict⟩ :=
      kitchenComplete_stays_making_or_advances_one_step state nextState orderId k now res o hfind hstep
    exact ⟨o', hfind', hle, hub, hstrict⟩
  | confirm orderId =>
    have ⟨o', hfind', _, _, hrank⟩ :=
      confirmOrder_advances_one_step state nextState orderId now res o hfind hstep
    exact ⟨o', hfind', by omega, by omega, fun _ => hrank⟩
  | complete orderId =>
    have ⟨o', hfind', _, _, hrank⟩ :=
      completeOrder_advances_one_step state nextState orderId now res o hfind hstep
    exact ⟨o', hfind', by omega, by omega, fun _ => hrank⟩

theorem only_waiting_payment_can_pay (state : DomainState) (orderId : String)
    (now : Nat) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hne : o.status ≠ .waiting_payment) :
    execPayOrder state orderId now = .error .INVALID_STATE_TRANSITION := by
  unfold execPayOrder
  rw [hfind]
  simp [hne]

theorem only_ready_pickup_can_complete (state : DomainState) (orderId : String)
    (now : Nat) (o : Order)
    (hfind : findOrder state.orders orderId = some o)
    (hne : o.status ≠ .ready_pickup) :
    execCompleteOrder state orderId now = .error .INVALID_STATE_TRANSITION := by
  unfold execCompleteOrder
  rw [hfind]
  simp [hne]

theorem completed_has_no_forward_transition (state : DomainState) (fa : ForwardAction)
    (now : Nat) (o : Order)
    (hfind : findOrder state.orders fa.targetOrderId = some o)
    (hcomp : o.status = .completed) :
    stepForward state fa now = .error .INVALID_STATE_TRANSITION := by
  cases fa with
  | pay orderId =>
    dsimp only [ForwardAction.targetOrderId] at hfind
    simp [stepForward, execPayOrder, hfind, hcomp]
  | kitchenComplete orderId k =>
    dsimp only [ForwardAction.targetOrderId] at hfind
    simp [stepForward, execKitchenComplete, hfind, hcomp]
  | confirm orderId =>
    dsimp only [ForwardAction.targetOrderId] at hfind
    simp [stepForward, execConfirmOrder, hfind, hcomp]
  | complete orderId =>
    dsimp only [ForwardAction.targetOrderId] at hfind
    simp [stepForward, execCompleteOrder, hfind, hcomp]

/-! ## Property 2: Unpaid orders never appear in any kitchen list -/

theorem unpaid_not_visible_to_kitchen (o : Order) (k : Kitchen)
    (hwait : o.status = .waiting_payment) :
    isVisibleToKitchen o k = false := by
  simp [isVisibleToKitchen, hwait]

theorem kitchenOrders_only_making (state : DomainState) (k : Kitchen) (o : Order)
    (hmem : o ∈ kitchenOrders state k) : o.status = .making := by
  unfold kitchenOrders at hmem
  simp only [List.mem_filter] at hmem
  have hvis : isVisibleToKitchen o k = true := hmem.2
  unfold isVisibleToKitchen at hvis
  cases hs : o.status with
  | making => simp [hs]
  | waiting_payment => simp [hs] at hvis
  | waiting_counter => simp [hs] at hvis
  | ready_pickup => simp [hs] at hvis
  | completed => simp [hs] at hvis

theorem unpaid_never_in_kitchenOrders (state : DomainState) (k : Kitchen) (o : Order)
    (hmem : o ∈ kitchenOrders state k) : o.status ≠ .waiting_payment := by
  have hmaking := kitchenOrders_only_making state k o hmem
  rw [hmaking]
  intro h
  cases h

/-! ## Property 3: Order total always equals sum of unitPrice * qty -/

def orderTotalValid (o : Order) : Prop :=
  o.total = itemsTotal o.items

def allOrdersTotalValid (state : DomainState) : Prop :=
  ∀ o, o ∈ state.orders → orderTotalValid o

theorem allOrdersTotalValid_initial : allOrdersTotalValid DomainState.initial := by
  intro o hmem
  cases hmem

theorem allOrdersTotalValid_upsert {orders : List Order} {order : Order}
    (hvalid : ∀ o, o ∈ orders → orderTotalValid o)
    (horder : orderTotalValid order) :
    ∀ o, o ∈ upsertOrder orders order → orderTotalValid o := by
  intro o hmem
  cases mem_upsertOrder hmem with
  | inl heq => subst heq; exact horder
  | inr hold => exact hvalid o hold

theorem prepareOrderItemsAux_total_eq_itemsTotal
    (state : DomainState) (assignKitchen : Bool) (rawItems : List OrderItemInput) :
    ∀ (qtyAcc : List (String × Nat)) (hasMismatch : Bool) (prepared : PreparedOrderItems),
      prepareOrderItemsAux state assignKitchen qtyAcc hasMismatch rawItems = .ok prepared →
      prepared.total = itemsTotal prepared.snapshots := by
  induction rawItems with
  | nil =>
    intro qtyAcc hasMismatch prepared h
    unfold prepareOrderItemsAux at h
    split at h
    · cases h
    · injection h with hprep
      subst hprep
      rfl
  | cons line rest ih =>
    intro qtyAcc hasMismatch prepared h
    unfold prepareOrderItemsAux at h
    cases hline : validateOrderLine state assignKitchen qtyAcc hasMismatch line with
    | error e => rw [hline] at h; cases h
    | ok triple =>
      rw [hline] at h
      cases triple with
      | mk snap pair =>
        cases pair with
        | mk nextAcc mismatch =>
          dsimp only at h
          cases htail : prepareOrderItemsAux state assignKitchen nextAcc mismatch rest with
          | error e => rw [htail] at h; cases h
          | ok tail =>
            rw [htail] at h
            dsimp only at h
            injection h with hprep
            subst hprep
            simp only [itemsTotal]
            rw [ih nextAcc mismatch tail htail]

theorem prepareOrderItems_total_eq_itemsTotal
    (state : DomainState) (rawItems : List OrderItemInput) (assignKitchen : Bool)
    (prepared : PreparedOrderItems)
    (h : prepareOrderItems state rawItems assignKitchen = .ok prepared) :
    prepared.total = itemsTotal prepared.snapshots := by
  unfold prepareOrderItems at h
  cases rawItems with
  | nil => cases h
  | cons line rest =>
    exact prepareOrderItemsAux_total_eq_itemsTotal state assignKitchen (line :: rest) [] false prepared h

theorem routeItems_preserves_itemsTotal (menu : List MenuItem) (items : List OrderItem) :
    ∀ (routed : List OrderItem) (hasA hasB : Bool),
      routeItems menu items = .ok (routed, hasA, hasB) →
      itemsTotal routed = itemsTotal items := by
  induction items with
  | nil =>
    intro routed hasA hasB h
    unfold routeItems at h
    injection h with hpair
    injection hpair with hrouted _
    subst hrouted
    rfl
  | cons item rest ih =>
    intro routed hasA hasB h
    unfold routeItems at h
    cases hmenu : findMenu menu item.menuItemId with
    | none => rw [hmenu] at h; cases h
    | some menuItem =>
      rw [hmenu] at h
      dsimp only at h
      cases hrec : routeItems menu rest with
      | error e => rw [hrec] at h; cases h
      | ok triple =>
        rw [hrec] at h
        cases triple with
        | mk routedRest flags =>
          cases flags with
          | mk restA restB =>
            dsimp only at h
            injection h with hpair
            injection hpair with hrouted _
            subst hrouted
            simp only [itemsTotal]
            rw [ih routedRest restA restB hrec]

theorem clearItemKitchens_preserves_itemsTotal (items : List OrderItem) :
    itemsTotal (clearItemKitchens items) = itemsTotal items := by
  induction items with
  | nil => rfl
  | cons item rest ih =>
    simp only [clearItemKitchens, itemsTotal, ih]

theorem execCreateMenuItem_orders {state nextState : DomainState}
    {rawName : String} {price : Int} {kitchen : Kitchen} {paused : Bool} {res : ActionResult}
    (h : execCreateMenuItem state rawName price kitchen paused = .ok (nextState, res)) :
    nextState.orders = state.orders := by
  unfold execCreateMenuItem at h
  dsimp only at h
  split at h
  · cases h
  · split at h
    · cases h
    · split at h
      · cases h
      · try dsimp only at h
        injection h with hpair
        injection hpair with hst _
        subst hst
        rfl

theorem execUpdateMenuItem_orders {state nextState : DomainState} {itemId : String}
    {optName : Option String} {optPrice : Option Int}
    {optKitchen : Option Kitchen} {optPaused : Option Bool} {res : ActionResult}
    (h : execUpdateMenuItem state itemId optName optPrice optKitchen optPaused = .ok (nextState, res)) :
    nextState.orders = state.orders := by
  unfold execUpdateMenuItem at h
  cases hfind : findMenu state.menu itemId with
  | none => rw [hfind] at h; cases h
  | some existing =>
    rw [hfind] at h
    dsimp only at h
    cases hname : validateOptionalMenuName existing.name optName with
    | error e => rw [hname] at h; cases h
    | ok nextName =>
      rw [hname] at h
      dsimp only at h
      cases hprice : validateOptionalPrice existing.price optPrice with
      | error e => rw [hprice] at h; cases h
      | ok nextPrice =>
        rw [hprice] at h
        dsimp only at h
        injection h with hpair
        injection hpair with hst _
        subst hst
        rfl

theorem execUpdateMenuItemCost_orders {state nextState : DomainState} {itemId : String}
    {optCost : Option Int} {res : ActionResult}
    (h : execUpdateMenuItemCost state itemId optCost = .ok (nextState, res)) :
    nextState.orders = state.orders := by
  unfold execUpdateMenuItemCost at h
  cases hfind : findMenu state.menu itemId with
  | none => rw [hfind] at h; cases h
  | some existing =>
    rw [hfind] at h
    dsimp only at h
    cases optCost with
    | none =>
      dsimp only at h
      injection h with hpair
      injection hpair with hst _
      subst hst
      rfl
    | some c =>
      dsimp only at h
      split at h
      · cases h
      · injection h with hpair
        injection hpair with hst _
        subst hst
        rfl

theorem execSetOpeningCash_orders {state nextState : DomainState} {amount : Int}
    {res : ActionResult}
    (h : execSetOpeningCash state amount = .ok (nextState, res)) :
    nextState.orders = state.orders := by
  unfold execSetOpeningCash at h
  split at h
  · cases h
  · dsimp only at h
    injection h with hpair
    injection hpair with hst _
    subst hst
    rfl

theorem execSetActualCash_orders {state nextState : DomainState} {optAmount : Option Int}
    {res : ActionResult}
    (h : execSetActualCash state optAmount = .ok (nextState, res)) :
    nextState.orders = state.orders := by
  unfold execSetActualCash at h
  cases optAmount with
  | none =>
    dsimp only at h
    injection h with hpair
    injection hpair with hst _
    subst hst
    rfl
  | some amount =>
    dsimp only at h
    split at h
    · cases h
    · injection h with hpair
      injection hpair with hst _
      subst hst
      rfl

theorem execCreateOrder_preserves_orderTotalValid
    {state nextState : DomainState} {deviceId : String}
    {items : List OrderItemInput} {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execCreateOrder state deviceId items now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execCreateOrder at h
  split at h
  · cases h
  · cases hprep : prepareOrderItems state items false with
    | error e => rw [hprep] at h; cases h
    | ok prepared =>
      rw [hprep] at h
      dsimp only at h
      split at h
      · cases h
      · cases halloc : allocatePaymentCode state.orders state.counters.nextPaymentCode none with
        | none => rw [halloc] at h; cases h
        | some allocPair =>
          rw [halloc] at h
          cases allocPair with
          | mk code nextNumber =>
            dsimp only at h
            split at h
            · cases h
            · injection h with hpair
              injection hpair with hst _
              subst hst
              have htot : prepared.total = itemsTotal prepared.snapshots :=
                prepareOrderItems_total_eq_itemsTotal state items false prepared hprep
              exact allOrdersTotalValid_upsert hvalid htot

theorem execCreateDirectOrder_preserves_orderTotalValid
    {state nextState : DomainState} {items : List OrderItemInput}
    {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execCreateDirectOrder state items now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execCreateDirectOrder at h
  cases hprep : prepareOrderItems state items true with
  | error e => rw [hprep] at h; cases h
  | ok prepared =>
    rw [hprep] at h
    dsimp only at h
    split at h
    · cases h
    · injection h with hpair
      injection hpair with hst _
      subst hst
      have htot : prepared.total = itemsTotal prepared.snapshots :=
        prepareOrderItems_total_eq_itemsTotal state items true prepared hprep
      exact allOrdersTotalValid_upsert hvalid htot

theorem execPayOrder_preserves_orderTotalValid
    {state nextState : DomainState} {orderId : String} {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execPayOrder state orderId now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execPayOrder at h
  cases hfind : findOrder state.orders orderId with
  | none => rw [hfind] at h; cases h
  | some order =>
    rw [hfind] at h
    dsimp only at h
    split at h
    · cases h
    · split at h
      · cases h
      · cases hroute : routeItems state.menu order.items with
        | error e => rw [hroute] at h; cases h
        | ok routed =>
          rw [hroute] at h
          cases routed with
          | mk routedItems flags =>
            cases flags with
            | mk hasA hasB =>
              dsimp only at h
              injection h with hpair
              injection hpair with hst _
              subst hst
              have hmem : order ∈ state.orders := (findOrder_mem hfind).1
              have hord : order.total = itemsTotal order.items := hvalid order hmem
              have hrt : itemsTotal routedItems = itemsTotal order.items :=
                routeItems_preserves_itemsTotal state.menu order.items routedItems hasA hasB hroute
              have hnew : order.total = itemsTotal routedItems := by rw [hord, hrt]
              exact allOrdersTotalValid_upsert hvalid hnew

theorem execKitchenComplete_preserves_orderTotalValid
    {state nextState : DomainState} {orderId : String} {k : Kitchen}
    {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execKitchenComplete state orderId k now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execKitchenComplete at h
  cases hfind : findOrder state.orders orderId with
  | none => rw [hfind] at h; cases h
  | some order =>
    rw [hfind] at h
    dsimp only at h
    split at h
    · cases h
    · split at h
      · cases h
      · split at h
        · cases h
        · try dsimp only at h
          injection h with hpair
          injection hpair with hst _
          subst hst
          have hord : orderTotalValid order := hvalid order (findOrder_mem hfind).1
          exact allOrdersTotalValid_upsert hvalid hord

theorem execConfirmOrder_preserves_orderTotalValid
    {state nextState : DomainState} {orderId : String} {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execConfirmOrder state orderId now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execConfirmOrder at h
  cases hfind : findOrder state.orders orderId with
  | none => rw [hfind] at h; cases h
  | some order =>
    rw [hfind] at h
    dsimp only at h
    split at h
    · cases h
    · injection h with hpair
      injection hpair with hst _
      subst hst
      have hord : orderTotalValid order := hvalid order (findOrder_mem hfind).1
      exact allOrdersTotalValid_upsert hvalid hord

theorem execCompleteOrder_preserves_orderTotalValid
    {state nextState : DomainState} {orderId : String} {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execCompleteOrder state orderId now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execCompleteOrder at h
  cases hfind : findOrder state.orders orderId with
  | none => rw [hfind] at h; cases h
  | some order =>
    rw [hfind] at h
    dsimp only at h
    split at h
    · cases h
    · injection h with hpair
      injection hpair with hst _
      subst hst
      have hord : orderTotalValid order := hvalid order (findOrder_mem hfind).1
      exact allOrdersTotalValid_upsert hvalid hord

theorem execUndoOrder_preserves_orderTotalValid
    {state nextState : DomainState} {orderId : String} {targetKitchen : Option Kitchen}
    {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : execUndoOrder state orderId targetKitchen = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  unfold execUndoOrder at h
  cases hfind : findOrder state.orders orderId with
  | none => rw [hfind] at h; cases h
  | some order =>
    rw [hfind] at h
    dsimp only at h
    have hord : orderTotalValid order := hvalid order (findOrder_mem hfind).1
    cases hstStatus : order.status with
    | waiting_payment => rw [hstStatus] at h; cases h
    | completed =>
      rw [hstStatus] at h; dsimp only at h
      split at h
      · cases h
      · injection h with hpair
        injection hpair with hst _
        subst hst
        exact allOrdersTotalValid_upsert hvalid hord
    | ready_pickup =>
      rw [hstStatus] at h; dsimp only at h
      split at h
      · cases h
      · injection h with hpair
        injection hpair with hst _
        subst hst
        exact allOrdersTotalValid_upsert hvalid hord
    | waiting_counter =>
      rw [hstStatus] at h; dsimp only at h
      cases hchosen : pickUndoKitchen targetKitchen order.kitchenStatus with
      | none => rw [hchosen] at h; cases h
      | some k =>
        rw [hchosen] at h; dsimp only at h
        split at h
        · cases h
        · split at h
          · cases h
          · injection h with hpair
            injection hpair with hst _
            subst hst
            exact allOrdersTotalValid_upsert hvalid hord
    | making =>
      rw [hstStatus] at h; dsimp only at h
      cases targetKitchen with
      | some k =>
        dsimp only at h
        split at h
        · cases h
        · split at h
          · cases h
          · injection h with hpair
            injection hpair with hst _
            subst hst
            exact allOrdersTotalValid_upsert hvalid hord
      | none =>
        dsimp only at h
        cases hdone : pickMostRecentDoneKitchen order.kitchenStatus with
        | some k =>
          rw [hdone] at h; dsimp only at h
          injection h with hpair
          injection hpair with hst _
          subst hst
          exact allOrdersTotalValid_upsert hvalid hord
        | none =>
          rw [hdone] at h; dsimp only at h
          cases hcode : resolveUndoPaymentCode state order with
          | error e => rw [hcode] at h; cases h
          | ok codePair =>
            rw [hcode] at h
            cases codePair with
            | mk finalPaymentCode nextPaymentCodeCounter =>
              dsimp only at h
              injection h with hpair
              injection hpair with hst _
              subst hst
              have hcleared : order.total = itemsTotal (clearItemKitchens order.items) := by
                rw [clearItemKitchens_preserves_itemsTotal]
                exact hord
              exact allOrdersTotalValid_upsert hvalid hcleared

theorem executePayload_preserves_orderTotalValid
    {state nextState : DomainState} {payload : ActionPayload} {now : Nat} {res : ActionResult}
    (hvalid : allOrdersTotalValid state)
    (h : executePayload state payload now = .ok (nextState, res)) :
    allOrdersTotalValid nextState := by
  cases payload with
  | createMenuItem name price kitchen paused =>
    have hord := execCreateMenuItem_orders h
    intro o hmem; rw [hord] at hmem; exact hvalid o hmem
  | updateMenuItem itemId name price kitchen paused =>
    have hord := execUpdateMenuItem_orders h
    intro o hmem; rw [hord] at hmem; exact hvalid o hmem
  | updateMenuItemCost itemId cost =>
    have hord := execUpdateMenuItemCost_orders h
    intro o hmem; rw [hord] at hmem; exact hvalid o hmem
  | createOrder deviceId items =>
    exact execCreateOrder_preserves_orderTotalValid hvalid h
  | createDirectOrder items =>
    exact execCreateDirectOrder_preserves_orderTotalValid hvalid h
  | payOrder orderId =>
    exact execPayOrder_preserves_orderTotalValid hvalid h
  | kitchenComplete orderId kitchen =>
    exact execKitchenComplete_preserves_orderTotalValid hvalid h
  | confirmOrder orderId =>
    exact execConfirmOrder_preserves_orderTotalValid hvalid h
  | completeOrder orderId =>
    exact execCompleteOrder_preserves_orderTotalValid hvalid h
  | undoOrder orderId targetKitchen =>
    exact execUndoOrder_preserves_orderTotalValid hvalid h
  | setOpeningCash amount =>
    have hord := execSetOpeningCash_orders h
    intro o hmem; rw [hord] at hmem; exact hvalid o hmem
  | setActualCash amount =>
    have hord := execSetActualCash_orders h
    intro o hmem; rw [hord] at hmem; exact hvalid o hmem

theorem orderTotal_eq_sum
    (state : DomainState) (action : Action) (now : Nat) (out : StepOutput)
    (hvalid : allOrdersTotalValid state)
    (hstep : step state action now = .ok out) :
    allOrdersTotalValid out.state := by
  unfold step at hstep
  cases hval : validateActionId action.actionId with
  | none => rw [hval] at hstep; cases hstep
  | some cleanId =>
    rw [hval] at hstep; dsimp only at hstep
    cases hfind : findIdempotency state.idempotency cleanId with
    | some entry =>
      rw [hfind] at hstep; dsimp only at hstep
      split at hstep
      · injection hstep with hout
        subst hout
        exact hvalid
      · cases hstep
    | none =>
      rw [hfind] at hstep; dsimp only at hstep
      cases hexec : executePayload state action.payload now with
      | error e => rw [hexec] at hstep; cases hstep
      | ok pair =>
        rw [hexec] at hstep
        cases pair with
        | mk nextState res =>
          dsimp only at hstep
          injection hstep with hout
          subst hout
          intro o hmem
          exact executePayload_preserves_orderTotalValid hvalid hexec o hmem

theorem runSteps_preserves_orderTotalValid (state : DomainState) (actions : List (Action × Nat))
    (hvalid : allOrdersTotalValid state) :
    allOrdersTotalValid (runSteps state actions) := by
  induction actions generalizing state with
  | nil => exact hvalid
  | cons hd tl ih =>
    cases hd with
    | mk action now =>
      unfold runSteps
      cases hstep : step state action now with
      | error _ => exact ih state hvalid
      | ok out => exact ih out.state (orderTotal_eq_sum state action now out hvalid hstep)

theorem reachable_orderTotal_eq_sum (actions : List (Action × Nat)) (o : Order)
    (hmem : o ∈ (runSteps DomainState.initial actions).orders) :
    o.total = itemsTotal o.items :=
  runSteps_preserves_orderTotalValid DomainState.initial actions allOrdersTotalValid_initial o hmem

/-! ## Property 4: Expected cash equals openingCash + paidTotal -/

def sumOrderTotals : List Order → Nat
  | [] => 0
  | o :: rest => o.total + sumOrderTotals rest

def paidItemsTotal : List Order → Nat
  | [] => 0
  | o :: rest => (if isPaidStatus o.status then itemsTotal o.items else 0) + paidItemsTotal rest

theorem paidOrdersTotal_eq_sum_filter (orders : List Order) :
    paidOrdersTotal orders = sumOrderTotals (orders.filter (fun o => isPaidStatus o.status)) := by
  induction orders with
  | nil => rfl
  | cons o rest ih =>
    cases hp : isPaidStatus o.status with
    | true => simp [paidOrdersTotal, sumOrderTotals, hp, ih]
    | false => simp [paidOrdersTotal, hp, ih]

theorem expectedCash_eq_opening_plus_paid (state : DomainState) :
    (generateReport state).expectedCash =
      state.cash.openingCash + paidOrdersTotal state.orders := by
  rfl

theorem expectedCash_eq_opening_plus_filtered_paid (state : DomainState) :
    (generateReport state).expectedCash =
      state.cash.openingCash + sumOrderTotals (state.orders.filter (fun o => isPaidStatus o.status)) := by
  rw [expectedCash_eq_opening_plus_paid, paidOrdersTotal_eq_sum_filter]

theorem paidOrdersTotal_eq_paidItemsTotal (orders : List Order)
    (hvalid : ∀ o, o ∈ orders → orderTotalValid o) :
    paidOrdersTotal orders = paidItemsTotal orders := by
  induction orders with
  | nil => rfl
  | cons o rest ih =>
    have ho : o.total = itemsTotal o.items := hvalid o (List.Mem.head rest)
    have hrest : ∀ x, x ∈ rest → orderTotalValid x := fun x hx => hvalid x (List.Mem.tail o hx)
    simp only [paidOrdersTotal, paidItemsTotal, ho, ih hrest]

theorem expectedCash_eq_opening_plus_item_sums (state : DomainState)
    (hvalid : allOrdersTotalValid state) :
    (generateReport state).expectedCash =
      state.cash.openingCash + paidItemsTotal state.orders := by
  rw [expectedCash_eq_opening_plus_paid, paidOrdersTotal_eq_paidItemsTotal state.orders hvalid]

theorem reachable_expectedCash_eq_opening_plus_item_sums (actions : List (Action × Nat)) :
    let finalState := runSteps DomainState.initial actions
    (generateReport finalState).expectedCash =
      finalState.cash.openingCash + paidItemsTotal finalState.orders :=
  expectedCash_eq_opening_plus_item_sums
    (runSteps DomainState.initial actions)
    (runSteps_preserves_orderTotalValid DomainState.initial actions allOrdersTotalValid_initial)

/-! ## Property 5: Idempotency preserves state and result on replay -/

theorem idempotent_replay_preserves_state
    (state : DomainState) (action : Action) (now₁ now₂ : Nat) (out₁ : StepOutput)
    (h₁ : step state action now₁ = .ok out₁) :
    step out₁.state action now₂ =
      .ok { state := out₁.state, result := out₁.result, deduplicated := true } := by
  unfold step at h₁ ⊢
  cases hval : validateActionId action.actionId with
  | none => rw [hval] at h₁; cases h₁
  | some cleanId =>
    rw [hval] at h₁
    try dsimp only at h₁ ⊢
    cases hfind : findIdempotency state.idempotency cleanId with
    | some entry =>
      rw [hfind] at h₁
      try dsimp only at h₁
      split at h₁
      · rename_i hpay
        injection h₁ with hout
        subst hout
        try dsimp only
        rw [hfind]
        simp [hpay]
      · cases h₁
    | none =>
      rw [hfind] at h₁
      try dsimp only at h₁
      cases hexec : executePayload state action.payload now₁ with
      | error e => rw [hexec] at h₁; cases h₁
      | ok pair =>
        rw [hexec] at h₁
        cases pair with
        | mk nextState res =>
          try dsimp only at h₁
          injection h₁ with hout
          subst hout
          simp [findIdempotency]

theorem idempotent_conflict_rejected
    (state : DomainState) (action₁ action₂ : Action) (now₁ now₂ : Nat) (out₁ : StepOutput)
    (h₁ : step state action₁ now₁ = .ok out₁)
    (hsameId : validateActionId action₂.actionId = validateActionId action₁.actionId)
    (hdiff : action₁.payload ≠ action₂.payload) :
    step out₁.state action₂ now₂ = .error .ACTION_ID_CONFLICT := by
  unfold step at h₁ ⊢
  rw [hsameId]
  cases hval : validateActionId action₁.actionId with
  | none => rw [hval] at h₁; cases h₁
  | some cleanId =>
    rw [hval] at h₁
    try dsimp only at h₁ ⊢
    cases hfind : findIdempotency state.idempotency cleanId with
    | some entry =>
      rw [hfind] at h₁
      try dsimp only at h₁
      split at h₁
      · rename_i hpay
        injection h₁ with hout
        subst hout
        try dsimp only
        rw [hfind]
        have hne : entry.payload ≠ action₂.payload := by rw [hpay]; exact hdiff
        simp [hne]
      · cases h₁
    | none =>
      rw [hfind] at h₁
      try dsimp only at h₁
      cases hexec : executePayload state action₁.payload now₁ with
      | error e => rw [hexec] at h₁; cases h₁
      | ok pair =>
        rw [hexec] at h₁
        cases pair with
        | mk nextState res =>
          try dsimp only at h₁
          injection h₁ with hout
          subst hout
          simp [findIdempotency, hdiff]

end Rondo
