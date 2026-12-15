namespace Rondo

def minItemQty : Nat := 1
def maxItemQty : Nat := 20
def maxUnpaidOrdersPerDevice : Nat := 3
def paymentCodeMin : Nat := 1
def paymentCodeMax : Nat := 999
def pickupCodeStart : Nat := 1000
def maxMenuNameLength : Nat := 80
def maxActionIdLength : Nat := 128

inductive Kitchen where
  | A
  | B
  deriving Repr, BEq, DecidableEq

def Kitchen.toString : Kitchen → String
  | .A => "A"
  | .B => "B"

inductive OrderStatus where
  | waiting_payment
  | making
  | waiting_counter
  | ready_pickup
  | completed
  deriving Repr, BEq, DecidableEq

def OrderStatus.rank : OrderStatus → Nat
  | .waiting_payment => 0
  | .making          => 1
  | .waiting_counter => 2
  | .ready_pickup    => 3
  | .completed       => 4

def OrderStatus.toString : OrderStatus → String
  | .waiting_payment => "waiting_payment"
  | .making          => "making"
  | .waiting_counter => "waiting_counter"
  | .ready_pickup    => "ready_pickup"
  | .completed       => "completed"

def isPaidStatus (s : OrderStatus) : Bool :=
  match s with
  | .waiting_payment => false
  | _ => true

inductive ErrorCode where
  | INVALID_INPUT
  | INVALID_ACTION_ID
  | ACTION_ID_CONFLICT
  | EMPTY_ORDER
  | INVALID_QUANTITY
  | ITEM_NOT_FOUND
  | ITEM_PAUSED
  | PRICE_MISMATCH
  | MAX_UNPAID_ORDERS_REACHED
  | PAYMENT_CODE_EXHAUSTED
  | ORDER_NOT_FOUND
  | INVALID_STATE_TRANSITION
  | KITCHEN_NOT_ASSIGNED
  | KITCHEN_ALREADY_DONE
  | KITCHEN_NOT_DONE
  | INVALID_UNDO_TARGET
  | INVALID_PRICE
  | INVALID_COST
  | INVALID_CASH_AMOUNT
  | INVALID_MENU_NAME
  deriving Repr, BEq, DecidableEq

def ErrorCode.toString : ErrorCode → String
  | .INVALID_INPUT             => "INVALID_INPUT"
  | .INVALID_ACTION_ID         => "INVALID_ACTION_ID"
  | .ACTION_ID_CONFLICT        => "ACTION_ID_CONFLICT"
  | .EMPTY_ORDER               => "EMPTY_ORDER"
  | .INVALID_QUANTITY          => "INVALID_QUANTITY"
  | .ITEM_NOT_FOUND            => "ITEM_NOT_FOUND"
  | .ITEM_PAUSED               => "ITEM_PAUSED"
  | .PRICE_MISMATCH            => "PRICE_MISMATCH"
  | .MAX_UNPAID_ORDERS_REACHED => "MAX_UNPAID_ORDERS_REACHED"
  | .PAYMENT_CODE_EXHAUSTED    => "PAYMENT_CODE_EXHAUSTED"
  | .ORDER_NOT_FOUND           => "ORDER_NOT_FOUND"
  | .INVALID_STATE_TRANSITION  => "INVALID_STATE_TRANSITION"
  | .KITCHEN_NOT_ASSIGNED      => "KITCHEN_NOT_ASSIGNED"
  | .KITCHEN_ALREADY_DONE      => "KITCHEN_ALREADY_DONE"
  | .KITCHEN_NOT_DONE          => "KITCHEN_NOT_DONE"
  | .INVALID_UNDO_TARGET       => "INVALID_UNDO_TARGET"
  | .INVALID_PRICE             => "INVALID_PRICE"
  | .INVALID_COST              => "INVALID_COST"
  | .INVALID_CASH_AMOUNT       => "INVALID_CASH_AMOUNT"
  | .INVALID_MENU_NAME         => "INVALID_MENU_NAME"

structure OrderItemInput where
  menuItemId : String
  qty : Int
  expectedUnitPrice : Int
  deriving Repr, BEq, DecidableEq

structure OrderItem where
  menuItemId : String
  name : String
  qty : Nat
  unitPrice : Nat
  subtotal : Nat
  kitchen : Option Kitchen
  deriving Repr, BEq, DecidableEq

structure KitchenProgress where
  required : Bool
  done : Bool
  doneAt : Option Nat
  deriving Repr, BEq, DecidableEq

structure OrderKitchenStatus where
  kitchenA : KitchenProgress
  kitchenB : KitchenProgress
  deriving Repr, BEq, DecidableEq

def KitchenProgress.empty : KitchenProgress :=
  { required := false, done := false, doneAt := none }

def OrderKitchenStatus.empty : OrderKitchenStatus :=
  { kitchenA := KitchenProgress.empty, kitchenB := KitchenProgress.empty }

def OrderKitchenStatus.get (ks : OrderKitchenStatus) : Kitchen → KitchenProgress
  | .A => ks.kitchenA
  | .B => ks.kitchenB

def OrderKitchenStatus.markDone (ks : OrderKitchenStatus) (k : Kitchen) (now : Nat) : OrderKitchenStatus :=
  match k with
  | .A => { ks with kitchenA := { required := true, done := true, doneAt := some now } }
  | .B => { ks with kitchenB := { required := true, done := true, doneAt := some now } }

def OrderKitchenStatus.undoFlag (ks : OrderKitchenStatus) (k : Kitchen) : OrderKitchenStatus :=
  match k with
  | .A => { ks with kitchenA := { required := ks.kitchenA.required, done := false, doneAt := none } }
  | .B => { ks with kitchenB := { required := ks.kitchenB.required, done := false, doneAt := none } }

def OrderKitchenStatus.allDone (ks : OrderKitchenStatus) : Bool :=
  (!ks.kitchenA.required || ks.kitchenA.done) &&
  (!ks.kitchenB.required || ks.kitchenB.done)

structure MenuItem where
  id : String
  name : String
  price : Nat
  kitchen : Kitchen
  paused : Bool
  cost : Option Nat
  sortOrder : Nat
  deriving Repr, BEq, DecidableEq

structure Order where
  id : String
  deviceId : String
  paymentCode : Option String
  pickupCode : Option String
  status : OrderStatus
  items : List OrderItem
  total : Nat
  kitchenStatus : OrderKitchenStatus
  createdAt : Nat
  paidAt : Option Nat
  waitingCounterAt : Option Nat
  counterConfirmedAt : Option Nat
  completedAt : Option Nat
  deriving Repr, BEq, DecidableEq

structure StateCounters where
  nextPaymentCode : Nat
  nextPickupCode : Nat
  nextOrderSeq : Nat
  nextMenuItemSeq : Nat
  deriving Repr, BEq, DecidableEq

structure CashState where
  openingCash : Nat
  actualCash : Option Nat
  deriving Repr, BEq, DecidableEq

inductive ActionPayload where
  | createMenuItem (name : String) (price : Int) (kitchen : Kitchen) (paused : Bool)
  | updateMenuItem (itemId : String) (name : Option String) (price : Option Int)
      (kitchen : Option Kitchen) (paused : Option Bool)
  | updateMenuItemCost (itemId : String) (cost : Option Int)
  | createOrder (deviceId : String) (items : List OrderItemInput)
  | createDirectOrder (items : List OrderItemInput)
  | payOrder (orderId : String)
  | kitchenComplete (orderId : String) (kitchen : Kitchen)
  | confirmOrder (orderId : String)
  | completeOrder (orderId : String)
  | undoOrder (orderId : String) (targetKitchen : Option Kitchen)
  | setOpeningCash (amount : Int)
  | setActualCash (amount : Option Int)
  deriving Repr, BEq, DecidableEq

structure Action where
  actionId : String
  payload : ActionPayload
  deriving Repr, BEq, DecidableEq

inductive ActionResult where
  | order (order : Order)
  | menuItem (item : MenuItem)
  | cash (cash : CashState)
  deriving Repr, BEq, DecidableEq

structure IdempotencyEntry where
  actionId : String
  payload : ActionPayload
  result : ActionResult
  deriving Repr, BEq, DecidableEq

structure DomainState where
  menu : List MenuItem
  orders : List Order
  counters : StateCounters
  cash : CashState
  idempotency : List IdempotencyEntry
  deriving Repr, BEq, DecidableEq

def DomainState.initial : DomainState :=
  { menu := []
    orders := []
    counters :=
      { nextPaymentCode := paymentCodeMin
        nextPickupCode := pickupCodeStart
        nextOrderSeq := 1
        nextMenuItemSeq := 1 }
    cash := { openingCash := 0, actualCash := none }
    idempotency := [] }

structure StepOutput where
  state : DomainState
  result : ActionResult
  deduplicated : Bool
  deriving Repr, BEq, DecidableEq

inductive ForwardAction where
  | pay (orderId : String)
  | kitchenComplete (orderId : String) (kitchen : Kitchen)
  | confirm (orderId : String)
  | complete (orderId : String)
  deriving Repr, BEq, DecidableEq

def padLeftZero (width : Nat) (n : Nat) : String :=
  let s := toString n
  if s.length ≥ width then s
  else String.mk (List.replicate (width - s.length) '0') ++ s

def isReservedKey (k : String) : Bool :=
  k == "__proto__" || k == "constructor" || k == "prototype"

def validateActionId (raw : String) : Option String :=
  let trimmed := raw.trim
  if trimmed.length = 0 ∨ trimmed.length > maxActionIdLength ∨ isReservedKey trimmed = true then
    none
  else
    some trimmed

def findMenu (menu : List MenuItem) (id : String) : Option MenuItem :=
  match menu with
  | [] => none
  | m :: rest => if m.id = id then some m else findMenu rest id

def upsertMenu (menu : List MenuItem) (item : MenuItem) : List MenuItem :=
  match menu with
  | [] => [item]
  | m :: rest =>
    if m.id = item.id then item :: rest
    else m :: upsertMenu rest item

def findOrder (orders : List Order) (id : String) : Option Order :=
  match orders with
  | [] => none
  | o :: rest => if o.id = id then some o else findOrder rest id

def upsertOrder (orders : List Order) (order : Order) : List Order :=
  match orders with
  | [] => [order]
  | o :: rest =>
    if o.id = order.id then order :: rest
    else o :: upsertOrder rest order

def findIdempotency (entries : List IdempotencyEntry) (actionId : String) : Option IdempotencyEntry :=
  match entries with
  | [] => none
  | e :: rest => if e.actionId = actionId then some e else findIdempotency rest actionId

def itemsTotal : List OrderItem → Nat
  | [] => 0
  | item :: rest => item.unitPrice * item.qty + itemsTotal rest

def clearItemKitchens : List OrderItem → List OrderItem
  | [] => []
  | item :: rest => { item with kitchen := none } :: clearItemKitchens rest

def routeItems (menu : List MenuItem) : List OrderItem → Except ErrorCode (List OrderItem × Bool × Bool)
  | [] => .ok ([], false, false)
  | item :: rest =>
    match findMenu menu item.menuItemId with
    | none => .error .ITEM_NOT_FOUND
    | some menuItem =>
      match routeItems menu rest with
      | .error e => .error e
      | .ok (routedRest, hasA, hasB) =>
        let k := menuItem.kitchen
        let nextA := (k == .A) || hasA
        let nextB := (k == .B) || hasB
        .ok ({ item with kitchen := some k } :: routedRest, nextA, nextB)

/-- True when an item of the order is paused on the menu now. An unpaid order
holding one can no longer be paid (his call, 12-15). Items missing from the
menu are left to `routeItems`. -/
def hasPausedItem (menu : List MenuItem) : List OrderItem → Bool
  | [] => false
  | item :: rest =>
    match findMenu menu item.menuItemId with
    | some menuItem => menuItem.paused || hasPausedItem menu rest
    | none => hasPausedItem menu rest

def getQtyAcc (acc : List (String × Nat)) (id : String) : Nat :=
  match acc with
  | [] => 0
  | (k, v) :: rest => if k = id then v else getQtyAcc rest id

def setQtyAcc (acc : List (String × Nat)) (id : String) (v : Nat) : List (String × Nat) :=
  match acc with
  | [] => [(id, v)]
  | (k, old) :: rest => if k = id then (k, v) :: rest else (k, old) :: setQtyAcc rest id v

structure PreparedOrderItems where
  snapshots : List OrderItem
  total : Nat
  hasA : Bool
  hasB : Bool
  deriving Repr, BEq, DecidableEq

def validateOrderLine (state : DomainState) (assignKitchen : Bool)
    (qtyAcc : List (String × Nat)) (hasMismatch : Bool) (line : OrderItemInput) :
    Except ErrorCode (OrderItem × List (String × Nat) × Bool) :=
  if line.qty < (minItemQty : Int) ∨ line.qty > (maxItemQty : Int) then
    .error .INVALID_QUANTITY
  else
    match findMenu state.menu line.menuItemId with
    | none => .error .ITEM_NOT_FOUND
    | some menuItem =>
      if menuItem.paused then
        .error .ITEM_PAUSED
      else
        let qtyNat := line.qty.toNat
        let nextQty := getQtyAcc qtyAcc menuItem.id + qtyNat
        if nextQty > maxItemQty then
          .error .INVALID_QUANTITY
        else
          let mismatch := hasMismatch || decide (line.expectedUnitPrice ≠ (menuItem.price : Int))
          let nextAcc := setQtyAcc qtyAcc menuItem.id nextQty
          let assignedKitchen := if assignKitchen then some menuItem.kitchen else none
          let snap : OrderItem :=
            { menuItemId := menuItem.id
              name := menuItem.name
              qty := qtyNat
              unitPrice := menuItem.price
              subtotal := menuItem.price * qtyNat
              kitchen := assignedKitchen }
          .ok (snap, nextAcc, mismatch)

def prepareOrderItemsAux (state : DomainState) (assignKitchen : Bool)
    (qtyAcc : List (String × Nat)) (hasMismatch : Bool) :
    List OrderItemInput → Except ErrorCode PreparedOrderItems
  | [] =>
    if hasMismatch then
      .error .PRICE_MISMATCH
    else
      .ok { snapshots := [], total := 0, hasA := false, hasB := false }
  | line :: rest =>
    match validateOrderLine state assignKitchen qtyAcc hasMismatch line with
    | .error e => .error e
    | .ok (snap, nextAcc, mismatch) =>
      match prepareOrderItemsAux state assignKitchen nextAcc mismatch rest with
      | .error e => .error e
      | .ok tail =>
        .ok
          { snapshots := snap :: tail.snapshots
            total := snap.unitPrice * snap.qty + tail.total
            hasA := (snap.kitchen == some .A) || tail.hasA
            hasB := (snap.kitchen == some .B) || tail.hasB }

def prepareOrderItems (state : DomainState) (rawItems : List OrderItemInput)
    (assignKitchen : Bool) : Except ErrorCode PreparedOrderItems :=
  match rawItems with
  | [] => .error .EMPTY_ORDER
  | _ => prepareOrderItemsAux state assignKitchen [] false rawItems

def isActiveUnpaidCode (orders : List Order) (excludeOrderId : Option String) (code : String) : Bool :=
  orders.any (fun o =>
    o.status == .waiting_payment &&
    (match excludeOrderId with | none => true | some ex => o.id != ex) &&
    o.paymentCode == some code)

def allocatePaymentCodeLoop (orders : List Order) (excludeOrderId : Option String)
    (startNumber : Nat) (offset : Nat) : Nat → Option (String × Nat)
  | 0 => none
  | remaining + 1 =>
    let totalSlots := paymentCodeMax - paymentCodeMin + 1
    let candidate := ((startNumber - paymentCodeMin + offset) % totalSlots) + paymentCodeMin
    let formatted := padLeftZero 3 candidate
    if !isActiveUnpaidCode orders excludeOrderId formatted then
      let nextNumber := ((candidate - paymentCodeMin + 1) % totalSlots) + paymentCodeMin
      some (formatted, nextNumber)
    else
      allocatePaymentCodeLoop orders excludeOrderId startNumber (offset + 1) remaining

def allocatePaymentCode (orders : List Order) (startNumber : Nat)
    (excludeOrderId : Option String := none) : Option (String × Nat) :=
  let totalSlots := paymentCodeMax - paymentCodeMin + 1
  allocatePaymentCodeLoop orders excludeOrderId startNumber 0 totalSlots

def countUnpaidForDevice (orders : List Order) (deviceId : String) : Nat :=
  match orders with
  | [] => 0
  | o :: rest =>
    let hit := if o.deviceId = deviceId ∧ o.status = .waiting_payment then 1 else 0
    hit + countUnpaidForDevice rest deviceId

def pickMostRecentDoneKitchen (ks : OrderKitchenStatus) : Option Kitchen :=
  let aDone := ks.kitchenA.required && ks.kitchenA.done
  let bDone := ks.kitchenB.required && ks.kitchenB.done
  if aDone && bDone then
    let aAt := ks.kitchenA.doneAt.getD 0
    let bAt := ks.kitchenB.doneAt.getD 0
    if bAt ≥ aAt then some .B else some .A
  else if aDone then
    some .A
  else if bDone then
    some .B
  else
    none

def execCreateMenuItem (state : DomainState) (rawName : String) (price : Int)
    (kitchen : Kitchen) (paused : Bool) : Except ErrorCode (DomainState × ActionResult) :=
  let name := rawName.trim
  if name.length = 0 ∨ name.length > maxMenuNameLength then
    .error .INVALID_MENU_NAME
  else if price < 0 then
    .error .INVALID_PRICE
  else
    let itemId := "item_" ++ padLeftZero 4 state.counters.nextMenuItemSeq
    if isReservedKey itemId || (findMenu state.menu itemId).isSome then
      .error .INVALID_INPUT
    else
      let item : MenuItem :=
        { id := itemId
          name := name
          price := price.toNat
          kitchen := kitchen
          paused := paused
          cost := none
          sortOrder := state.counters.nextMenuItemSeq }
      let nextState : DomainState :=
        { state with
          menu := upsertMenu state.menu item
          counters := { state.counters with nextMenuItemSeq := state.counters.nextMenuItemSeq + 1 } }
      .ok (nextState, .menuItem item)

def validateOptionalMenuName (current : String) : Option String → Except ErrorCode String
  | none => .ok current
  | some rawName =>
    let trimmed := rawName.trim
    if trimmed.length = 0 ∨ trimmed.length > maxMenuNameLength then
      .error .INVALID_MENU_NAME
    else
      .ok trimmed

def validateOptionalPrice (current : Nat) : Option Int → Except ErrorCode Nat
  | none => .ok current
  | some p =>
    if p < 0 then .error .INVALID_PRICE else .ok p.toNat

def execUpdateMenuItem (state : DomainState) (itemId : String)
    (optName : Option String) (optPrice : Option Int)
    (optKitchen : Option Kitchen) (optPaused : Option Bool) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findMenu state.menu itemId with
  | none => .error .ITEM_NOT_FOUND
  | some existing =>
    match validateOptionalMenuName existing.name optName with
    | .error e => .error e
    | .ok nextName =>
      match validateOptionalPrice existing.price optPrice with
      | .error e => .error e
      | .ok nextPrice =>
        let nextKitchen := optKitchen.getD existing.kitchen
        let nextPaused := optPaused.getD existing.paused
        let updated : MenuItem :=
          { existing with
            name := nextName
            price := nextPrice
            kitchen := nextKitchen
            paused := nextPaused }
        let nextState : DomainState :=
          { state with menu := upsertMenu state.menu updated }
        .ok (nextState, .menuItem updated)

def execUpdateMenuItemCost (state : DomainState) (itemId : String) (optCost : Option Int) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findMenu state.menu itemId with
  | none => .error .ITEM_NOT_FOUND
  | some existing =>
    match optCost with
    | none =>
      let updated := { existing with cost := none }
      .ok ({ state with menu := upsertMenu state.menu updated }, .menuItem updated)
    | some c =>
      if c < 0 then
        .error .INVALID_COST
      else
        let updated := { existing with cost := some c.toNat }
        .ok ({ state with menu := upsertMenu state.menu updated }, .menuItem updated)

def execCreateOrder (state : DomainState) (deviceId : String)
    (items : List OrderItemInput) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  if deviceId.trim.length = 0 then
    .error .INVALID_INPUT
  else
    match prepareOrderItems state items false with
    | .error e => .error e
    | .ok prepared =>
      if countUnpaidForDevice state.orders deviceId ≥ maxUnpaidOrdersPerDevice then
        .error .MAX_UNPAID_ORDERS_REACHED
      else
        match allocatePaymentCode state.orders state.counters.nextPaymentCode none with
        | none => .error .PAYMENT_CODE_EXHAUSTED
        | some (code, nextNumber) =>
          let orderId := "ord_" ++ padLeftZero 6 state.counters.nextOrderSeq
          if isReservedKey orderId || (findOrder state.orders orderId).isSome then
            .error .INVALID_INPUT
          else
            let order : Order :=
              { id := orderId
                deviceId := deviceId
                paymentCode := some code
                pickupCode := none
                status := .waiting_payment
                items := prepared.snapshots
                total := prepared.total
                kitchenStatus := OrderKitchenStatus.empty
                createdAt := now
                paidAt := none
                waitingCounterAt := none
                counterConfirmedAt := none
                completedAt := none }
            let nextState : DomainState :=
              { state with
                orders := upsertOrder state.orders order
                counters :=
                  { state.counters with
                    nextPaymentCode := nextNumber
                    nextOrderSeq := state.counters.nextOrderSeq + 1 } }
            .ok (nextState, .order order)

def execCreateDirectOrder (state : DomainState) (items : List OrderItemInput) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match prepareOrderItems state items true with
  | .error e => .error e
  | .ok prepared =>
    let orderId := "ord_" ++ padLeftZero 6 state.counters.nextOrderSeq
    if isReservedKey orderId || (findOrder state.orders orderId).isSome then
      .error .INVALID_INPUT
    else
      let pickupCode := toString state.counters.nextPickupCode
      let order : Order :=
        { id := orderId
          deviceId := "counter_direct"
          paymentCode := none
          pickupCode := some pickupCode
          status := .making
          items := prepared.snapshots
          total := prepared.total
          kitchenStatus :=
            { kitchenA := { required := prepared.hasA, done := false, doneAt := none }
              kitchenB := { required := prepared.hasB, done := false, doneAt := none } }
          createdAt := now
          paidAt := some now
          waitingCounterAt := none
          counterConfirmedAt := none
          completedAt := none }
      let nextState : DomainState :=
        { state with
          orders := upsertOrder state.orders order
          counters :=
            { state.counters with
              nextPickupCode := state.counters.nextPickupCode + 1
              nextOrderSeq := state.counters.nextOrderSeq + 1 } }
      .ok (nextState, .order order)

def execPayOrder (state : DomainState) (orderId : String) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findOrder state.orders orderId with
  | none => .error .ORDER_NOT_FOUND
  | some order =>
    if order.status ≠ .waiting_payment then
      .error .INVALID_STATE_TRANSITION
    else if hasPausedItem state.menu order.items then
      .error .ITEM_PAUSED
    else
      match routeItems state.menu order.items with
      | .error e => .error e
      | .ok (routedItems, hasA, hasB) =>
        let pickupCode := toString state.counters.nextPickupCode
        let nextOrder : Order :=
          { order with
            status := .making
            pickupCode := some pickupCode
            paidAt := some now
            items := routedItems
            kitchenStatus :=
              { kitchenA := { required := hasA, done := false, doneAt := none }
                kitchenB := { required := hasB, done := false, doneAt := none } } }
        let nextState : DomainState :=
          { state with
            orders := upsertOrder state.orders nextOrder
            counters := { state.counters with nextPickupCode := state.counters.nextPickupCode + 1 } }
        .ok (nextState, .order nextOrder)

def execKitchenComplete (state : DomainState) (orderId : String) (kitchen : Kitchen) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findOrder state.orders orderId with
  | none => .error .ORDER_NOT_FOUND
  | some order =>
    if order.status ≠ .making then
      .error .INVALID_STATE_TRANSITION
    else
      let progress := order.kitchenStatus.get kitchen
      if !progress.required then
        .error .KITCHEN_NOT_ASSIGNED
      else if progress.done then
        .error .KITCHEN_ALREADY_DONE
      else
        let nextKS := order.kitchenStatus.markDone kitchen now
        let allDone := nextKS.allDone
        let nextOrder : Order :=
          { order with
            kitchenStatus := nextKS
            status := if allDone then .waiting_counter else .making
            waitingCounterAt := if allDone then some now else order.waitingCounterAt }
        let nextState : DomainState :=
          { state with orders := upsertOrder state.orders nextOrder }
        .ok (nextState, .order nextOrder)

def execConfirmOrder (state : DomainState) (orderId : String) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findOrder state.orders orderId with
  | none => .error .ORDER_NOT_FOUND
  | some order =>
    if order.status ≠ .waiting_counter then
      .error .INVALID_STATE_TRANSITION
    else
      let nextOrder : Order :=
        { order with
          status := .ready_pickup
          counterConfirmedAt := some now }
      let nextState : DomainState :=
        { state with orders := upsertOrder state.orders nextOrder }
      .ok (nextState, .order nextOrder)

def execCompleteOrder (state : DomainState) (orderId : String) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findOrder state.orders orderId with
  | none => .error .ORDER_NOT_FOUND
  | some order =>
    if order.status ≠ .ready_pickup then
      .error .INVALID_STATE_TRANSITION
    else
      let nextOrder : Order :=
        { order with
          status := .completed
          completedAt := some now }
      let nextState : DomainState :=
        { state with orders := upsertOrder state.orders nextOrder }
      .ok (nextState, .order nextOrder)

def pickUndoKitchen (targetKitchen : Option Kitchen) (ks : OrderKitchenStatus) : Option Kitchen :=
  match targetKitchen with
  | some k => some k
  | none => pickMostRecentDoneKitchen ks

def resolveUndoPaymentCode (state : DomainState) (order : Order) :
    Except ErrorCode (Option String × Nat) :=
  let needsNewCode : Bool :=
    match order.paymentCode with
    | none => true
    | some code =>
      state.orders.any (fun other =>
        other.id != order.id &&
        other.status == .waiting_payment &&
        other.paymentCode == some code)
  if needsNewCode then
    match allocatePaymentCode state.orders state.counters.nextPaymentCode (some order.id) with
    | none => .error .PAYMENT_CODE_EXHAUSTED
    | some (newCode, newNext) => .ok (some newCode, newNext)
  else
    .ok (order.paymentCode, state.counters.nextPaymentCode)

def execUndoOrder (state : DomainState) (orderId : String) (targetKitchen : Option Kitchen) :
    Except ErrorCode (DomainState × ActionResult) :=
  match findOrder state.orders orderId with
  | none => .error .ORDER_NOT_FOUND
  | some order =>
    match order.status with
    | .waiting_payment => .error .INVALID_STATE_TRANSITION
    | .completed =>
      if targetKitchen.isSome then
        .error .INVALID_UNDO_TARGET
      else
        let nextOrder : Order := { order with status := .ready_pickup, completedAt := none }
        .ok ({ state with orders := upsertOrder state.orders nextOrder }, .order nextOrder)
    | .ready_pickup =>
      if targetKitchen.isSome then
        .error .INVALID_UNDO_TARGET
      else
        let nextOrder : Order := { order with status := .waiting_counter, counterConfirmedAt := none }
        .ok ({ state with orders := upsertOrder state.orders nextOrder }, .order nextOrder)
    | .waiting_counter =>
      match pickUndoKitchen targetKitchen order.kitchenStatus with
      | none => .error .KITCHEN_NOT_DONE
      | some k =>
        let progress := order.kitchenStatus.get k
        if !progress.required then
          .error .KITCHEN_NOT_ASSIGNED
        else if !progress.done then
          .error .KITCHEN_NOT_DONE
        else
          let nextOrder : Order :=
            { order with
              status := .making
              waitingCounterAt := none
              kitchenStatus := order.kitchenStatus.undoFlag k }
          .ok ({ state with orders := upsertOrder state.orders nextOrder }, .order nextOrder)
    | .making =>
      match targetKitchen with
      | some k =>
        let progress := order.kitchenStatus.get k
        if !progress.required then
          .error .KITCHEN_NOT_ASSIGNED
        else if !progress.done then
          .error .KITCHEN_NOT_DONE
        else
          let nextOrder : Order :=
            { order with kitchenStatus := order.kitchenStatus.undoFlag k }
          .ok ({ state with orders := upsertOrder state.orders nextOrder }, .order nextOrder)
      | none =>
        match pickMostRecentDoneKitchen order.kitchenStatus with
        | some k =>
          let nextOrder : Order :=
            { order with kitchenStatus := order.kitchenStatus.undoFlag k }
          .ok ({ state with orders := upsertOrder state.orders nextOrder }, .order nextOrder)
        | none =>
          match resolveUndoPaymentCode state order with
          | .error e => .error e
          | .ok (finalPaymentCode, nextPaymentCodeCounter) =>
            let nextOrder : Order :=
              { order with
                status := .waiting_payment
                paymentCode := finalPaymentCode
                pickupCode := none
                paidAt := none
                waitingCounterAt := none
                counterConfirmedAt := none
                completedAt := none
                kitchenStatus := OrderKitchenStatus.empty
                items := clearItemKitchens order.items }
            let nextState : DomainState :=
              { state with
                orders := upsertOrder state.orders nextOrder
                counters := { state.counters with nextPaymentCode := nextPaymentCodeCounter } }
            .ok (nextState, .order nextOrder)

def execSetOpeningCash (state : DomainState) (amount : Int) :
    Except ErrorCode (DomainState × ActionResult) :=
  if amount < 0 then
    .error .INVALID_CASH_AMOUNT
  else
    let nextCash : CashState := { state.cash with openingCash := amount.toNat }
    .ok ({ state with cash := nextCash }, .cash nextCash)

def execSetActualCash (state : DomainState) (optAmount : Option Int) :
    Except ErrorCode (DomainState × ActionResult) :=
  match optAmount with
  | none =>
    let nextCash : CashState := { state.cash with actualCash := none }
    .ok ({ state with cash := nextCash }, .cash nextCash)
  | some amount =>
    if amount < 0 then
      .error .INVALID_CASH_AMOUNT
    else
      let nextCash : CashState := { state.cash with actualCash := some amount.toNat }
      .ok ({ state with cash := nextCash }, .cash nextCash)

def stepForward (state : DomainState) (fa : ForwardAction) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match fa with
  | .pay orderId => execPayOrder state orderId now
  | .kitchenComplete orderId k => execKitchenComplete state orderId k now
  | .confirm orderId => execConfirmOrder state orderId now
  | .complete orderId => execCompleteOrder state orderId now

def executePayload (state : DomainState) (payload : ActionPayload) (now : Nat) :
    Except ErrorCode (DomainState × ActionResult) :=
  match payload with
  | .createMenuItem name price kitchen paused =>
    execCreateMenuItem state name price kitchen paused
  | .updateMenuItem itemId name price kitchen paused =>
    execUpdateMenuItem state itemId name price kitchen paused
  | .updateMenuItemCost itemId cost =>
    execUpdateMenuItemCost state itemId cost
  | .createOrder deviceId items =>
    execCreateOrder state deviceId items now
  | .createDirectOrder items =>
    execCreateDirectOrder state items now
  | .payOrder orderId =>
    execPayOrder state orderId now
  | .kitchenComplete orderId kitchen =>
    execKitchenComplete state orderId kitchen now
  | .confirmOrder orderId =>
    execConfirmOrder state orderId now
  | .completeOrder orderId =>
    execCompleteOrder state orderId now
  | .undoOrder orderId targetKitchen =>
    execUndoOrder state orderId targetKitchen
  | .setOpeningCash amount =>
    execSetOpeningCash state amount
  | .setActualCash amount =>
    execSetActualCash state amount

def step (state : DomainState) (action : Action) (now : Nat) :
    Except ErrorCode StepOutput :=
  match validateActionId action.actionId with
  | none => .error .INVALID_ACTION_ID
  | some cleanId =>
    match findIdempotency state.idempotency cleanId with
    | some entry =>
      if entry.payload = action.payload then
        .ok { state := state, result := entry.result, deduplicated := true }
      else
        .error .ACTION_ID_CONFLICT
    | none =>
      match executePayload state action.payload now with
      | .error e => .error e
      | .ok (nextState, result) =>
        let entry : IdempotencyEntry :=
          { actionId := cleanId, payload := action.payload, result := result }
        let finalState : DomainState :=
          { nextState with idempotency := entry :: nextState.idempotency }
        .ok { state := finalState, result := result, deduplicated := false }

def runSteps (state : DomainState) : List (Action × Nat) → DomainState
  | [] => state
  | (action, now) :: rest =>
    match step state action now with
    | .ok out => runSteps out.state rest
    | .error _ => runSteps state rest

def isVisibleToKitchen (o : Order) (k : Kitchen) : Bool :=
  match o.status with
  | .making =>
    match o.pickupCode, o.paidAt with
    | some _, some _ =>
      let progress := o.kitchenStatus.get k
      progress.required && !progress.done &&
        o.items.any (fun item => match item.kitchen with | some ik => ik == k | none => false)
    | _, _ => false
  | _ => false

def kitchenOrders (state : DomainState) (k : Kitchen) : List Order :=
  state.orders.filter (fun o => isVisibleToKitchen o k)

def countBoardPreparing (orders : List Order) : Nat :=
  match orders with
  | [] => 0
  | o :: rest =>
    let hit :=
      match o.pickupCode, o.status with
      | some _, .making => 1
      | _, _ => 0
    hit + countBoardPreparing rest

def countBoardReady (orders : List Order) : Nat :=
  match orders with
  | [] => 0
  | o :: rest =>
    let hit :=
      match o.pickupCode, o.status with
      | some _, .waiting_counter => 1
      | some _, .ready_pickup => 1
      | _, _ => 0
    hit + countBoardReady rest

def paidOrdersTotal : List Order → Nat
  | [] => 0
  | o :: rest => (if isPaidStatus o.status then o.total else 0) + paidOrdersTotal rest

def countPaidOrders : List Order → Nat
  | [] => 0
  | o :: rest => (if isPaidStatus o.status then 1 else 0) + countPaidOrders rest

def countUnpaidOrders : List Order → Nat
  | [] => 0
  | o :: rest => (if isPaidStatus o.status then 0 else 1) + countUnpaidOrders rest

def itemSoldQtyInOrderItems (menuItemId : String) : List OrderItem → Nat
  | [] => 0
  | item :: rest =>
    (if item.menuItemId = menuItemId then item.qty else 0) +
      itemSoldQtyInOrderItems menuItemId rest

def menuItemSoldQty (menuItemId : String) : List Order → Nat
  | [] => 0
  | o :: rest =>
    (if isPaidStatus o.status then itemSoldQtyInOrderItems menuItemId o.items else 0) +
      menuItemSoldQty menuItemId rest

def computeTotalCost (menu : List MenuItem) (orders : List Order) : Nat :=
  match menu with
  | [] => 0
  | m :: rest =>
    let unitCost := m.cost.getD 0
    menuItemSoldQty m.id orders * unitCost + computeTotalCost rest orders

structure Report where
  openingCash : Nat
  paidOrderCount : Nat
  paidTotal : Nat
  expectedCash : Nat
  actualCash : Option Nat
  cashDifference : Option Int
  unpaidOrderCount : Nat
  totalCost : Nat
  totalGrossProfit : Int
  deriving Repr, BEq, DecidableEq

def generateReport (state : DomainState) : Report :=
  let paidTotal := paidOrdersTotal state.orders
  let expectedCash := state.cash.openingCash + paidTotal
  let cashDiff := state.cash.actualCash.map (fun a => (a : Int) - (expectedCash : Int))
  let totalCost := computeTotalCost state.menu state.orders
  let totalGrossProfit := (paidTotal : Int) - (totalCost : Int)
  { openingCash := state.cash.openingCash
    paidOrderCount := countPaidOrders state.orders
    paidTotal := paidTotal
    expectedCash := expectedCash
    actualCash := state.cash.actualCash
    cashDifference := cashDiff
    unpaidOrderCount := countUnpaidOrders state.orders
    totalCost := totalCost
    totalGrossProfit := totalGrossProfit }

end Rondo
