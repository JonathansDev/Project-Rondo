import Rondo.Core

open Rondo

private def stripLineEnd (s : String) : String :=
  let s := if s.endsWith "\n" then s.dropRight 1 else s
  if s.endsWith "\r" then s.dropRight 1 else s

private def parseInt (s : String) : Option Int :=
  if s.startsWith "-" then
    match (s.drop 1).toNat? with
    | some n => some (- Int.ofNat n)
    | none => none
  else
    match s.toNat? with
    | some n => some (Int.ofNat n)
    | none => none

private def parseKitchen (s : String) : Option Kitchen :=
  if s == "A" then some .A
  else if s == "B" then some .B
  else none

private def parseBoolFlag (s : String) : Option Bool :=
  if s == "0" then some false
  else if s == "1" then some true
  else none

private def parseOptString (s : String) : Option (Option String) :=
  if s == "-" then some none
  else if s.startsWith "S:" then some (some (s.drop 2))
  else none

private def parseOptInt (s : String) : Option (Option Int) :=
  if s == "-" then some none
  else (parseInt s).map some

private def parseOptKitchen (s : String) : Option (Option Kitchen) :=
  if s == "-" then some none
  else (parseKitchen s).map some

private def parseOptBool (s : String) : Option (Option Bool) :=
  if s == "-" then some none
  else (parseBoolFlag s).map some

private def parseItemEntry (s : String) : Option OrderItemInput :=
  match s.splitOn "," with
  | [menuItemId, qtyStr, priceStr] =>
    match parseInt qtyStr, parseInt priceStr with
    | some qty, some expectedPrice =>
      some { menuItemId := menuItemId, qty := qty, expectedUnitPrice := expectedPrice }
    | _, _ => none
  | _ => none

private def parseItemsList : List String → Option (List OrderItemInput)
  | [] => some []
  | entry :: rest =>
    match parseItemEntry entry, parseItemsList rest with
    | some item, some tail => some (item :: tail)
    | _, _ => none

private def parseItemsSpec (s : String) : Option (List OrderItemInput) :=
  if s == "" then some []
  else parseItemsList (s.splitOn ";")

private def parseActionLine (line : String) : Option (Action × Nat) :=
  match line.splitOn "\t" with
  | ["CREATE_MENU", nowStr, actionId, name, priceStr, kitchenStr, pausedStr] =>
    match nowStr.toNat?, parseInt priceStr, parseKitchen kitchenStr, parseBoolFlag pausedStr with
    | some now, some price, some kitchen, some paused =>
      some ({ actionId := actionId, payload := .createMenuItem name price kitchen paused }, now)
    | _, _, _, _ => none
  | ["UPDATE_MENU", nowStr, actionId, itemId, optNameStr, optPriceStr, optKitchenStr, optPausedStr] =>
    match nowStr.toNat?, parseOptString optNameStr, parseOptInt optPriceStr,
          parseOptKitchen optKitchenStr, parseOptBool optPausedStr with
    | some now, some optName, some optPrice, some optKitchen, some optPaused =>
      some ({ actionId := actionId, payload := .updateMenuItem itemId optName optPrice optKitchen optPaused }, now)
    | _, _, _, _, _ => none
  | ["UPDATE_COST", nowStr, actionId, itemId, optCostStr] =>
    match nowStr.toNat?, parseOptInt optCostStr with
    | some now, some optCost =>
      some ({ actionId := actionId, payload := .updateMenuItemCost itemId optCost }, now)
    | _, _ => none
  | ["CREATE_ORDER", nowStr, actionId, deviceId, itemsSpec] =>
    match nowStr.toNat?, parseItemsSpec itemsSpec with
    | some now, some items =>
      some ({ actionId := actionId, payload := .createOrder deviceId items }, now)
    | _, _ => none
  | ["CREATE_DIRECT_ORDER", nowStr, actionId, itemsSpec] =>
    match nowStr.toNat?, parseItemsSpec itemsSpec with
    | some now, some items =>
      some ({ actionId := actionId, payload := .createDirectOrder items }, now)
    | _, _ => none
  | ["PAY_ORDER", nowStr, actionId, orderId] =>
    match nowStr.toNat? with
    | some now => some ({ actionId := actionId, payload := .payOrder orderId }, now)
    | none => none
  | ["KITCHEN_COMPLETE", nowStr, actionId, orderId, kitchenStr] =>
    match nowStr.toNat?, parseKitchen kitchenStr with
    | some now, some kitchen =>
      some ({ actionId := actionId, payload := .kitchenComplete orderId kitchen }, now)
    | _, _ => none
  | ["CONFIRM_ORDER", nowStr, actionId, orderId] =>
    match nowStr.toNat? with
    | some now => some ({ actionId := actionId, payload := .confirmOrder orderId }, now)
    | none => none
  | ["COMPLETE_ORDER", nowStr, actionId, orderId] =>
    match nowStr.toNat? with
    | some now => some ({ actionId := actionId, payload := .completeOrder orderId }, now)
    | none => none
  | ["UNDO_ORDER", nowStr, actionId, orderId, optKitchenStr] =>
    match nowStr.toNat?, parseOptKitchen optKitchenStr with
    | some now, some optKitchen =>
      some ({ actionId := actionId, payload := .undoOrder orderId optKitchen }, now)
    | _, _ => none
  | ["SET_OPENING_CASH", nowStr, actionId, amountStr] =>
    match nowStr.toNat?, parseInt amountStr with
    | some now, some amount =>
      some ({ actionId := actionId, payload := .setOpeningCash amount }, now)
    | _, _ => none
  | ["SET_ACTUAL_CASH", nowStr, actionId, optAmountStr] =>
    match nowStr.toNat?, parseOptInt optAmountStr with
    | some now, some optAmount =>
      some ({ actionId := actionId, payload := .setActualCash optAmount }, now)
    | _, _ => none
  | _ => none

private def formatStateSummary (state : DomainState) : String :=
  let report := generateReport state
  let kA := (kitchenOrders state .A).length
  let kB := (kitchenOrders state .B).length
  let actualStr := (report.actualCash.map toString).getD "-"
  let diffStr := (report.cashDifference.map toString).getD "-"
  let prepCount := countBoardPreparing state.orders
  let readyCount := countBoardReady state.orders
  String.intercalate "|"
    [ toString kA
    , toString kB
    , toString report.paidOrderCount
    , toString report.unpaidOrderCount
    , toString report.paidTotal
    , toString report.openingCash
    , toString report.expectedCash
    , actualStr
    , diffStr
    , toString report.totalCost
    , toString report.totalGrossProfit
    , toString prepCount
    , toString readyCount
    ]

private def formatStepLine (state : DomainState) (outcome : Except ErrorCode StepOutput) : String :=
  match outcome with
  | .error code =>
    "err|" ++ code.toString ++ "|" ++ formatStateSummary state
  | .ok out =>
    let dedup := if out.deduplicated then "1" else "0"
    let (orderId, statusStr, totalStr, payCode, pickCode, menuItemId) :=
      match out.result with
      | .order o =>
        (o.id, o.status.toString, toString o.total, o.paymentCode.getD "-", o.pickupCode.getD "-", "-")
      | .menuItem m =>
        ("-", "-", "-", "-", "-", m.id)
      | .cash _ =>
        ("-", "-", "-", "-", "-", "-")
    String.intercalate "|"
      [ "ok"
      , dedup
      , orderId
      , statusStr
      , totalStr
      , payCode
      , pickCode
      , menuItemId
      , formatStateSummary out.state
      ]

private partial def loop (stdin stdout : IO.FS.Stream) (state : DomainState) : IO Unit := do
  let rawLine ← stdin.getLine
  if rawLine.isEmpty then
    stdout.flush
    return ()
  let line := stripLineEnd rawLine
  if line == "RESET" then
    stdout.putStrLn "RESET_OK"
    loop stdin stdout DomainState.initial
  else if line == "SYNC" then
    stdout.putStrLn "SYNC_OK"
    stdout.flush
    loop stdin stdout state
  else if line == "" then
    loop stdin stdout state
  else
    match parseActionLine line with
    | none =>
      stdout.putStrLn ("PARSE_ERR|" ++ line)
      stdout.flush
      loop stdin stdout state
    | some (action, now) =>
      let outcome := step state action now
      let nextState :=
        match outcome with
        | .ok out => out.state
        | .error _ => state
      stdout.putStrLn (formatStepLine state outcome)
      loop stdin stdout nextState

def main : IO Unit := do
  let stdin ← IO.getStdin
  let stdout ← IO.getStdout
  loop stdin stdout DomainState.initial
