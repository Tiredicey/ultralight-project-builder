export const PACK_META = {
  id: 'it2406_07_pt1', code: '07 PT 1',
  title: 'SAP Quality Management Case Study Part II', shortTitle: 'QM Order-to-Cash',
  module: 'QM / WM / SD / FI', entry: 'webgui', screenshots: 3,
  description: 'Continue after Lab 2 goods receipt: Tasks 11–21 cover putaway, sales, picking, goods issue, billing, and incoming payment.'
}

export const dataFor = (suffix) => ({
  suffix, sapUser: `LEARN-${suffix}`, material: `ORWN1${suffix}`, customer: `Quality Bikes ${suffix}`,
  plant: 'SD00', storLoc: 'FG00', warehouse: '100', qty: '10', reference: `PO-${suffix}`
})

const manual = (label, instruction, values) => ({ op: 'manual', label, instruction, values })
const shot = (task, slug, caption) => ({ op: 'shot', name: `qm-pt1-t${task}-${slug}`, caption, label: caption })
const task = (id, title, role, area, txn, app, steps) => ({
  id, title, role, area, txn, shot: [17, 20, 21].includes(id),
  steps: (d) => [id === 11 ? { op: 'txn', code: txn, label: `Open ${app} (WebGUI)` } : { op: 'fioriApp', app, label: `Open ${app}` }, ...steps(d)]
})
const warehouse = 'Warehouse Employee', issue = 'Goods Issue Clerk', ar = 'AR Accountant'

export const TASKS = [
  task(11, 'Create putaway transfer order', warehouse, 'WM', 'LB11', 'Display Transfer Requirement – List for Material', (d) => [
    { op: 'qmTransferLookup', label: 'Look up the exact material in warehouse 100' },
    manual('Create putaway transfer order for the existing receipt', 'Verify Lab 2 movement 101 was posted first. Select only the transfer requirement linked to that purchase order receipt. If a TO already exists, record it rather than creating another. Prepare for putaway, press Enter to copy destination target quantity, then enter type and section and save. Record the putaway TO number.', { Warehouse: d.warehouse, Material: d.material, Plant: d.plant, 'Storage Location': d.storLoc, Type: '002', Section: '001' })
  ]),
  task(12, 'Confirm putaway transfer order', 'Warehouse Supervisor', 'WM', 'LT12', 'Confirm Transfer Order', (d) => [
    manual('Confirm the Task 11 order', 'Enter the verified putaway TO {putawayTo} and warehouse; review the material and quantity. Post only if the order is not yet confirmed.', { Warehouse: d.warehouse })
  ]),
  task(13, 'Create sales order', 'Sales Representative US West', 'SD', 'VA01', 'Manage Sales Orders – Version 2', (d) => [
    manual('Create or identify the sales order', 'Search the exact customer reference and customer before creating. Resolve the business partner number using SAP value help. Enter matching sold-to and ship-to parties. Use the requested date instructed for the exercise; check it in SAP before saving. Save and record the sales order number after validating the item and requested date.', { Type: 'OR', 'Sales Organization': 'UW00', 'Distribution Channel': 'WH', Division: 'BI', Customer: d.customer, Reference: d.reference, Product: d.material, Quantity: d.qty })
  ]),
  task(14, 'Create outbound delivery', issue, 'SD', 'VL01N', 'Create Outbound Deliveries From Sales Orders', (d) => [
    manual('Create the delivery for the Task 13 sales order', 'Check sales order {salesOrder} in document flow first and reuse an existing outbound delivery. In Fiori filter by ship-to and shipping point, clear planned creation date, and select only your order. In WebGUI use the exact sales order as the reference. Record the delivery number.', { Customer: d.customer, 'Shipping Point': d.plant })
  ]),
  task(15, 'Set outbound delivery picking location', issue, 'SD', 'VL02N', 'Change Outbound Delivery', (d) => [
    manual('Update the delivery picking location', 'Open delivery {outboundDelivery} and set the picking storage location for your item if it is not already set. Save and retain the delivery number.', { 'Storage Location': d.storLoc, Product: d.material })
  ]),
  task(16, 'Create outbound picking transfer order', issue, 'WM', 'LT03', 'Create Transfer Order – Outbound Delivery', (d) => [
    manual('Create the picking TO for the existing delivery', 'Check for an existing picking TO. Use delivery {outboundDelivery}, then activate the item, choose system-guided processing, adopt picking into the delivery, and post once. Record the picking TO number.', { Warehouse: d.warehouse, Plant: d.plant, 'Activate Item': 'Checked', Processing: 'System-Guided', 'Adopt Pick Quantity': '1' })
  ]),
  task(17, 'Confirm outbound picking transfer order', issue, 'WM', 'LT12', 'Confirm Transfer Order', (d) => [
    manual('Display confirmation data before posting', 'Open picking TO {pickingTo} (not the Task 11 putaway TO). Select Pick + Transfer, press Enter, and leave confirmation data visible for capture.', { Warehouse: d.warehouse, Confirmation: 'Pick + Transfer' }),
    shot(17, 'confirmation', 'Task 17 — Picking transfer order confirmation data'),
    manual('Confirm the reviewed picking TO', 'After capture, confirm only if the TO has not already been confirmed.')
  ]),
  task(18, 'Post outbound goods issue', issue, 'SD', 'VL02N', 'Manage Outbound Deliveries', (d) => [
    manual('Post customer shipment once', 'Open delivery {outboundDelivery} and confirm the picking TO is complete. Check document flow for existing goods issue. If none exists, use the current SAP business date as the actual goods issue date and post.', { Customer: d.customer })
  ]),
  task(19, 'Create billing document', ar, 'SD', 'VF01', 'Create Billing Documents', (d) => [
    manual('Create billing for the shipped delivery', 'Check delivery {outboundDelivery} in document flow for existing billing. Search the customer and select only the document linked to the shipped sales order. In WebGUI use the delivery reference. Save and record the billing number.', { Customer: d.customer })
  ]),
  task(20, 'Post billing document', ar, 'FI', 'VF02', 'Manage Billing Documents', (d) => [
    manual('Post the exact invoice and verify status', 'Find invoice {invoice}. Post only if To Be Posted; otherwise display the already-posted document. In WebGUI open Document Flow and leave the exact completed invoice with its linked accounting entry visible before capture.', { Search: `${d.customer}*` }),
    shot(20, 'billing-posted', 'Task 20 — Posted billing document')
  ]),
  task(21, 'Clear invoice with incoming payment', ar, 'FI', 'F-28', 'Post Incoming Payments', (d) => [
    manual('Prepare payment clearing without posting yet', 'Read the amount and currency from the exact open invoice item for billing document {invoice}. Confirm the posting date, journal entry date, and open fiscal period in SAP; do not use the VM clock. Select only the open item for the posted invoice. Verify that the balance is zero and leave the Process Open Items screen visible. If the item is already cleared, display it; do not pay again.', { 'Company Code': 'US00', 'Journal Entry Type': 'DZ', 'Bank G/L': '1810000', Customer: d.customer }),
    shot(21, 'payment-clearing', 'Task 21 — Invoice selected for clearing and zero balance'),
    manual('Post and verify the payment after capture', 'Post once and verify the assigned accounting document and cleared invoice. Do not post if there is any remaining difference or a different invoice is selected.')
  ])
]
