export const PACK_META = {
  id: 'it2406_07_lab2',
  code: '07 Lab 2',
  title: 'QM in SD & Procurement: End-to-End Inspection Lot & STO',
  shortTitle: 'QM in SD & Procurement',
  module: 'QM / SD / MM',
  entry: 'webgui',
  screenshots: 2,
  description: 'Create Customer BP, extend ORWN1### QM view, create Quality Info Record, Inspection Plan, Stock Transport Order, Goods Issue (351), Inspection Results, Usage Decision, and Goods Receipt (101).'
}

export const dataFor = (sfx) => ({
  suffix: sfx,
  sapUser: `LEARN-${sfx}`,
  customerName: `Quality Bikes ${sfx}`,
  material: `ORWN1${sfx}`,
  plantSupply: 'DL00',
  plantRecv: 'SD00',
  storLoc: 'FG00',
  salesOrg: 'UW00',
  distChannel: 'WH',
  division: 'BI',
  companyCode: 'US00',
  purchOrg: 'US00',
  purchGroup: 'N00',
  reconAcct: '1200000',
  qty: '10'
})

const S = (o) => o

export const TASKS = [
  {
    id: 1, title: 'Create Customer Business Partner', role: 'Sales Rep US West', area: 'SD', txn: 'BP', shot: false,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Manage Business Partner Master Data', label: 'Open Manage Business Partner' }),
      S({ op: 'manual', label: 'Create the organization and maintain FI Customer data', instruction: 'Before creating, search for the exact organization name. If it already exists, verify and complete missing data instead of creating a duplicate. Create → Organization and select FLCU00. In Basic Data set Search Term 1. In Roles → FLCU00, maintain Company Codes and Unloading Points, then apply the draft changes. In Fiori use Address → Address Details and show all fields. In WebGUI BP, open Address Overview, double-click the existing standard address, and choose More fields by the street address inside the dialog. Use F4 for Transportation Zone, select Region West, and confirm with OK. Verify the zone key 0000000002, time zone PST, and tax jurisdiction CA0000000. Choose Continue in the dialog, save the business partner, and reopen the standard address to confirm the values persisted.', values: { Role: 'FLCU00 (FI Customer)', Title: '0003 (Company)', Name: d.customerName, Street: 'Lusk Blvd.', City: 'San Diego', 'Postal Code': '92121', Country: 'US', Region: 'CA', Language: 'EN', 'Search Term 1': d.suffix, 'Company Code': d.companyCode, 'Reconciliation Account': d.reconAcct, 'Sort Key': '002', 'Planning Group': 'E3', 'Payment Terms': '0001', 'Payment History Record': 'Checked', 'Unloading Point': 'Dock 1', 'Customer Calendar': 'US', 'Transportation Zone': 'Region West', 'Time Zone': 'PST', 'Tax Jurisdiction': 'CA0000000' } }),
      S({ op: 'manual', label: 'Maintain sales-area data and save the business partner', instruction: 'In WebGUI BP, reopen the exact saved organization if resuming and switch to change mode. In the BP role dropdown select the code FLCU01, not the separate Customer description column. Open Sales and Distribution. For a new sales area, open F4 value help from the main Sales Organization field. Filter by sales organization, distribution channel, and division, select the exact matching row, then choose Enter on the main form. Confirm the three keys and that Sales District is editable before continuing. If there is no exact match, stop rather than substituting another sales area. Maintain Orders, Shipping, and Billing. In WebGUI Billing, use account assignment group 01 (Domestic Revenues) and enter 0 for each tax category UTXJ, UTX2, and UTX3. Save, reopen the same business partner, and confirm FLCU01 is maintained with the expected sales area and all three tax rows showing Exempt. In Fiori use Roles → FLCU01 → Sales Areas and apply the draft changes before saving.', values: { Role: 'FLCU01 (Customer)', 'Sales Organization': d.salesOrg, 'Distribution Channel': d.distChannel, Division: d.division, 'Sales District': 'US0002', Currency: 'USD', Incoterms: 'FOB', 'Incoterms Location 1': 'San Diego', 'Payment Terms': '0001', 'Delivery Priority': 'Normal item', 'Shipping Conditions': 'Standard', 'Delivery Plant': d.plantRecv, 'Account Assignment Group': 'Domestic Revenue', 'Partial Delivery Per Item': 'Partial delivery allowed', 'Price Group': 'Bulk buyer', 'Customer Pricing Procedure': '1 (Standard)', 'Tax Classification': '0 (Exempt) for all three categories' } }),
      S({ op: 'captureVar', varName: 'bpNumber', pattern: 'Business Partner\\s+(\\d{5,12})', optional: true, label: 'Capture BP #' })
    ]
  },
  {
    id: 2, title: 'Extend Material Master with QM View', role: 'Warehouse Supervisor', area: 'QM', txn: 'MM01', shot: false,
    steps: (d) => [
      S({ op: 'txn', code: 'MM01', label: 'Open Create Material (MM01)' }),
      S({ op: 'manual', label: 'Add Quality Management view', instruction: `Check MM03 first. If the QM view already exists for Plant ${d.plantSupply}, verify its inspection setup and use MM02 only if changes are needed. Otherwise in MM01 enter ${d.material} and Industry M (Mechanical engineering). Acknowledge the copied Finished Product type warning if shown. Select Quality Management using the row selector at the left (not the view text), check Create views selected, and enter Plant ${d.plantSupply}. In Insp. Setup add type 02 only if absent, mark it Active, and use Check to open its details. Clear Automatic UD, continue, and save. Reopen in MM03 and verify type 02 is Active and Automatic UD is off for the same material and plant.`, values: { Material: d.material, Plant: d.plantSupply, 'Insp. Type': '02 (Active, Auto UD off)' } })
    ]
  },
  {
    id: 3, title: 'Create Quality Info Record - Sales', role: 'Warehouse Supervisor', area: 'QM', txn: 'QV51', shot: false,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Create Quality Info Record', label: 'Open Create Quality Info Record - Sales' }),
      S({ op: 'manual', label: 'Create Quality Info Record', instruction: `Use the SAP-assigned customer number from Task 1, including when resuming without a captured number. In WebGUI, check QV53 for customer {bpNumber} and sales organization ${d.salesOrg} before creating. If ${d.material} is absent, use QV51 with the same customer and sales organization, choose Control data → New Info Record, enter the material, and confirm Before delivery is selected. Choose Continue and save. In QV53 reopen the same customer and sales organization, select the material using the row checkbox, and choose Info Record Details to verify Before delivery persisted.`, values: { 'Sales Org': d.salesOrg, Material: d.material, Customer: '{bpNumber}', Inspection: 'Before delivery' } })
    ]
  },
  {
    id: 4, title: 'Create Inspection Plan', role: 'Warehouse Supervisor', area: 'QM', txn: 'QP01', shot: false,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Manage Inspection Plans', label: 'Open Manage Inspection Plans' }),
      S({ op: 'manual', label: 'Set up the inspection plan and operation', instruction: 'Check whether a valid plan already exists for this material and plant. In General enter plant, usage, status, and unit. In Material Assignment search with the trailing wildcard and select the Dallas material. Create operation 0010 in Operations.', values: { 'Material search': `${d.material}*`, Plant: d.plantSupply, Usage: '6', 'Overall Status': '4', 'Unit of Measure': 'EA', Operation: '0010', 'Control Key': 'QM01', Description: 'Quality Inspection' } }),
      S({ op: 'manual', label: 'Add both characteristics and save the plan', instruction: 'Select operation 0010 and add both characteristics. For each one maintain Control Indicators, Catalog (selected set in Dallas), and Sample. Reopen the plan to edit if needed, then save and verify both characteristics are assigned to the operation.', values: { '0010': 'PACK — Packing OK — set PACK', '0020': 'COLOR — Color OK — set COLOR', 'Control Indicators': 'Characteristic Attribute; Sampling Procedure; Summarized Recording; Required Characteristic; Fixed Scope; No Documentation', 'Sampling Procedure': '100%-0', 'Base Sample Quantity': '1', 'Sample Unit': 'EA' } })
    ]
  },
  {
    id: 5, title: 'Create Stock Transport Order (ME21N)', role: 'Warehouse Employee', area: 'MM', txn: 'ME21N', shot: false,
    steps: (d) => [
      S({ op: 'txn', code: 'ME21N', label: 'Open Create Purchase Order (ME21N)' }),
      S({ op: 'manual', label: 'Create Stock Transport Order', instruction: `Order Type: Stock Transp. Order, Supplying Plant ${d.plantSupply}, Purch Org ${d.purchOrg}, Purch Group ${d.purchGroup}, Co Code ${d.companyCode}. Line: Material ${d.material}, Qty ${d.qty}, Plant ${d.plantRecv}, Stor Loc ${d.storLoc}. Use the same Women’s Off Road Bike material as in the QM setup: Task 5 omits the N in the handout, but the surrounding tasks use ${d.material}. Set delivery one week from today. If resuming, display the existing order instead of creating another one. Save and record the order number.`, values: { 'Order Type': 'UB (Stock Transp. Order)', 'Supplying Plant': d.plantSupply, 'Purchasing Organization': d.purchOrg, 'Purchasing Group': d.purchGroup, 'Company Code': d.companyCode, Material: d.material, Qty: d.qty, 'Receiving Plant / Storage Location': `${d.plantRecv}/${d.storLoc}`, 'Delivery Date': 'One week from today' } }),
      S({ op: 'captureVar', varName: 'poNumber', pattern: '(?:created under the number|(?:Order|PO)\\s+(?:number\\s+)?)\\s*(\\d{8,12})', optional: true, label: 'Capture PO #' })
    ]
  },
  {
    id: 6, title: 'Post Goods Issue for STO (MIGO 351)', role: 'Goods Issue Clerk', area: 'MM', txn: 'MIGO', shot: false,
    steps: (d) => [
      S({ op: 'txn', code: 'MIGO', label: 'Open Post Goods Movement (MIGO)' }),
      S({ op: 'manual', label: 'Goods Issue 351', instruction: `Select Goods Issue -> Purchase Order {poNumber}, Movement Type 351, Stor Loc ${d.storLoc}. Check existing order history before posting. If 351 is already posted, use its material document; otherwise tick Item OK, post once, and note the material document number. If the PO field above is not prefilled by this run, use the number from Task 5.`, values: { Action: 'Goods Issue', PO: '{poNumber}', 'Mov Type': '351', 'Stor Loc': d.storLoc } })
    ]
  },
  {
    id: 7, title: 'Display Inspection Lot', role: 'Goods Issue Clerk', area: 'QM', txn: 'QA03', shot: true,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Manage Inspection Lots', label: 'Open Manage Inspection Lots' }),
      S({ op: 'manual', label: 'Open Inspection Lot for ORWN1', instruction: `Filter by ${d.material} and open the Dallas inspection lot that matches your Task 6 goods-issue document; do not select by material alone if several lots exist. Record its lot number; show the lot heading and Origin tab with the material document, lot quantity, and sample size. Click Continue while those details are still on screen.`, values: { Material: d.material } }),
      S({ op: 'captureVar', varName: 'lotNumber', pattern: 'Inspection Lot\\s+(\\d{8,14})', optional: true, label: 'Capture Inspection Lot #' }),
      S({ op: 'shot', name: 'qm-lab2-t7-lot', caption: `Task 7: Inspection Lot details for ${d.material}` })
    ]
  },
  {
    id: 8, title: 'Record Inspection Results', role: 'Goods Issue Clerk', area: 'QM', txn: 'QE51N', shot: true,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Record Inspection Results', label: 'Open Record Inspection Results' }),
      S({ op: 'manual', label: 'Valuate both inspection results before capturing', instruction: `Open the exact Dallas lot recorded in Task 7 (Lot {lotNumber} if captured in this run). Check that both inspection objects are available. If the lot shows no operations or a zero sample, stop and check the Task 4 plan assignment and lot status with the instructor; do not generate another goods issue. If results are already saved, display and verify them rather than overwrite them. Otherwise use value help to enter COLOR / 4 (green), ${d.qty} Inspected, and 0 Nonconforming for both objects as directed by the handout. If SAP does not offer COLOR / 4 for an object, stop and confirm the expected code with the instructor. Leave both rows and the Valuated status visible, then click Continue without saving yet.`, values: { 'Code Group (both)': 'COLOR', 'Code (both)': '4 (green)', 'Inspected (each)': d.qty, 'Nonconforming (each)': '0', 'Required Status': 'Valuated' } }),
      S({ op: 'shot', name: 'qm-lab2-t8-valuated', caption: `Task 8: Both inspection results showing Valuated status for ${d.material}` }),
      S({ op: 'manual', label: 'Save the valuated results', instruction: 'After the screenshot has been captured, in WebGUI QE51N select both valuated rows and choose Close to complete the characteristics, then save once. If previously saved, verify both rows are closed instead. In Fiori save the results, then verify the characteristics are complete before proceeding. Do not force completion in QA11.' })
    ]
  },
  {
    id: 9, title: 'Make Usage Decision', role: 'Goods Issue Clerk', area: 'QM', txn: 'QA11', shot: false,
    steps: (d) => [
      S({ op: 'fioriApp', app: 'Manage Usage Decision', label: 'Open Manage Usage Decision' }),
      S({ op: 'manual', label: 'Accept Usage Decision', instruction: `Open the verified Task 7 lot ({lotNumber} if captured in this run). Confirm the results were saved. If there is no existing decision, edit and use F4 on the Usage Decision tab to select Goods issue → Accept in plant 0001. Save once and verify the recorded decision.`, values: { 'Code description': 'Goods issue → Accept', 'Code value-help plant': '0001' } })
    ]
  },
  {
    id: 10, title: 'Create Goods Receipt (MIGO 101)', role: 'Goods Receipt Clerk', area: 'MM', txn: 'MIGO', shot: false,
    steps: (d) => [
      S({ op: 'txn', code: 'MIGO', label: 'Open Post Goods Movement (MIGO)' }),
      S({ op: 'manual', label: 'Goods Receipt 101', instruction: `Select Goods Receipt -> Purchase Order {poNumber}, Movement Type 101, Stor Loc ${d.storLoc}. Use the existing Task 5 order if no PO number was captured in this run. Confirm Task 9 is saved and that order history does not already show the receipt for this transfer. Verify the quantity and receiving plant, tick Item OK and post once. Record the receipt material document number.`, values: { Action: 'Goods Receipt', PO: '{poNumber}', 'Mov Type': '101', 'Stor Loc': d.storLoc } })
    ]
  }
]
