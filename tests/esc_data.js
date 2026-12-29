// Dec 23: made-up escalation workbooks for the tests (no real person or number).
//   book(): the layout PAT downloads ("Vendor Contacts", "VM Team by Vendor" ...);   old(): the first consolidated workbook (one sheet for both)
const W = ['07:00-16:00', '15:00-00:00', '23:00-08:00'];
const other = () => ({
  'SC Escalation Matrix': [['Region', 'Country / Coverage', 'Escalation role', 'Contact / Team', 'Email / Contact detail', 'Purpose / Level', 'Hours / Source', 'Column_8'],
    ['AMS', 'North America and Canada', 'Country Lead', 'Test Carla', 'Country ownership', 'In-hours', 'SC AMS', null],
    ['AMS', 'LATAM and Mexico', 'Country Lead', 'Test Mayra', 'Country ownership', 'In-hours', 'SC AMS', null],
    ['AMS', 'All AMS', 'Order Management L1', 'Test mailbox', 'om1@example.com', 'In-hours', 'SC AMS', null],
    ['EMEA', 'All EMEA', 'Level 2', 'Test Sabi', 'sabi@example.com', 'Second escalation level', 'In-hours', 'SC EMEA']],
  'APJ OM Country Routing': [['Country', 'Order Management L1', 'Country Lead / OM L2', 'Routing instruction', 'Coverage'], ['Singapore', 'AP SG (Chatter group)', 'Not specified', 'Post in the group', '08:30–17:30 APAC'], ['Australia, New Zealand', 'aunz@example.com', 'Lead, Andy', 'Email to OM L1', '08:30–17:30 APAC']],
  'APJ OOH Contacts': [['Country / Coverage', 'First escalation contact', 'Mandatory copied distribution list', 'Instruction'], ['Southeast Asia & AEC', 'Test Teo', 'dl@example.com', 'Reach the first contact AND copy the list.'], ['Japan', 'Test Yuji', 'dl@example.com', 'Reach the first contact AND copy the list.']],
  'Operational Communication Flows': [['Region', 'Scenario', 'Sequence', 'Action / Channel', 'Decision / Required information', 'Source'], ['APJ', 'Part status', '1', 'Post in Chatter', 'If no response, use Teams.', 'x'], ['APJ', 'Part status', '2', 'Call the warehouse', '', 'x']],
  'Special Handling Rules': [['Region', 'Account / Country', 'Scenario', 'Required pathway', 'Additional instructions'], ['APJ', 'Garden Barn Singapore', 'Parts request', 'Ask the FSL first', 'x'], ['APJ', 'Japan', 'Parts returns', 'Return to the parts center', ''], ['EMEA', 'Unknown Customer Denmark', 'Parts request', 'Other', '']],
  'Account PET and NOC Routing': [['Account', 'Region', 'PET Queue', 'T2 NOC Team', 'T2 NOC Email'], ['The Garden Barn', 'AMS', 'The Garden Barn-PET-Team', 'Test T2 Team', 'noc-gardenbarn@example.com'], ['Unknown Customer', 'AMS', 'Unknown-PET', '', '']],
  'MSM Customer Ownership': [['Customer / Account', 'Primary CXM', 'Primary MSM', 'Secondary MSM', 'Primary SME (MCS)', 'Secondary SME (MCS)', 'CP Lead (MPS)'], ['The Garden Barn (SD WAN Solution)', 'Test Matt', 'Test Timothy', 'Not Applicable', 'Test Ann/Test Bea', 'Not Assigned', 'Not Applicable']],
  'MSM Contact Directory': [['Position', 'Name', 'Phone', 'Email'], ['CXM', 'Test Matt', '+1 555 010 0001', 'matt@example.com'], [null, 'Test Tim Othy', null, 'tim@example.com']],
  'CPR Routing': [['Account', 'State', 'CPR Ticket', 'Routing instruction'], ['The Garden Barn', 'Texas', '11110001', 'x'], ['The Garden Barn', 'Ohio', '11110002', 'x']]
});
const team = () => [['Name', 'Theater', 'Level', 'SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'Phone', 'Email', 'Teams', 'Note'],
  ['Test Vic', 'APJ', '1st', W[0], W[0], W[0], W[0], 'OFF', 'OFF', W[0], null, 'vic@example.com', null, null],
  ['Test Haina', 'APJ', '2nd', 'OFF', W[0], W[0], W[0], W[0], W[0], 'OFF', null, null, null, 'Contact detail not supplied in the file.xlsx.'],
  ['Test Zed', 'EMEA / AMS', '1st', 'OFF', W[1], W[1], W[1], W[1], W[1], 'OFF', '+359 88 000 0003', null, null, null],
  ['Backup, Test Karen', 'EMEA / AMS', 'Back-up', W[1], W[1], W[1], W[1], 'OFF', 'OFF', W[1], '+63 900 000 0009', null, null, 'Back-up only.'],
  ['Test Lucy', 'AMS', '1st', W[2], W[2], W[2], W[2], W[2], 'OFF', 'OFF', '+63 900 000 0001', null, null, null],
  ['Test Ken', 'AMS', '2nd', 'OFF', 'OFF', W[2], W[2], W[2], W[2], W[2], '+63 900 000 0002', null, null, null],
  ['Test Boss', 'AMS / EMEA / APJ', 'Management Support', null, null, null, null, null, null, null, null, 'boss@example.com', null, null]];
const VH = ['Vendor', 'Country', 'Level', 'Contact person', 'Position', 'Phone', 'Email', 'Microsoft Teams', 'Other way to reach', 'Hours', 'Note'];
const book = () => Object.assign({
  'Start Here': [['Vendor Escalation workbook'], ['text']],
  'Vendor Contacts': [['Step 1'], ['text'], ['hint'], VH,
    ['Barrister USA', 'United States', 1, 'Bar Dispatch', 'Dispatch', '+1 555 010 0101', 'dispatch@barrister.example', '', '', '24 hours', 'Give the case number'],
    ['Barrister USA', 'United States', 2, 'Bar Two', 'Service manager', '+1 555 010 0102', '', '', '', 'Mon-Fri', ''],
    ['Barrister USA', 'United States', 3, 'Bar Three', 'Account manager', '', '', 'Yes', '', '', ''],
    ['Barrister USA', 'United States', 4, 'Bar Four', 'Regional manager', '', 'four@barrister.example', '', '', '', ''],
    ['Barrister USA', 'United States', 5, 'Bar Five', 'Director', '', '', '', 'WhatsApp: +1 555 010 0105', '', ''],
    ['Barrister USA', 'United States', 6, 'Bar Six', 'Vice president', '+1 555 010 0106', '', '', '', '', ''],
    ['Exeo Global', 'All', 1, 'Exeo dispatch', '', '+65 6000 0001', 'dispatch@exeo.example', '', '', '24 hours', ''],
    ['Exeo Global', 'Singapore, Malaysia', 1, 'Exeo Singapore', '', '+65 6000 0002', '', '', '', '', ''],
    ['Exeo Global', 'All', 2, 'Exeo manager', 'Manager', '', '', 'manager@exeo.example', '', 'Mon–Fri', ''],
    ...[1, 2, 3, 4, 5].map(n => ['Excis', 'All', n, '', '', '', '', '', '', '', ''])],
  'VM Team by Vendor': [['Step 2'], ['text'], ['hint'], ['Vendor', 'Country', 'Region', '1st', '2nd', '3rd', '4th', '5th', 'Management Support', 'Vendor queue', 'Note'],
    ['Barrister', 'United States', 'AMS', 'Test Lucy', 'Test Ken', '', '', '', 'Test Boss', 'Test_SubK_US', ''], ['Excis', 'United States', 'AMS', 'Test Lucy', 'Test Ken', '', '', '', 'Test Boss', 'Test_Excis_US', '']],
  'VM Team': [['Team'], ['text'], ['hint'], ...team()], 'Lists': [['Vendors (drop-down list)', 'Team']]
}, other());
const M = (...a) => a, old = () => Object.assign({
  'Operational Import Guide': [['Sheet', 'Purpose / how to use'], ['Vendor Escalation Matrix', 'text']],
  'Vendor Escalation Matrix': [['Vendor', 'Region', 'Country', 'Level', 'Level name', 'Communication', 'Contact person', 'Contact detail', 'Hours / note'],
    M('Barrister', 'AMS', 'United States', '1', '1st', 'Phone', 'Test Lucy', '+63 900 000 0001', 'Sun–Thu 23:00–08:00 Manila. Vendor queue: Test_SubK_US.'),
    M('Barrister', 'AMS', 'United States', '2', '2nd', 'Phone', 'Test Ken', '+63 900 000 0002', 'Tue–Sat 23:00–08:00 Manila. Vendor queue: Test_SubK_US.'),
    M('Barrister', 'AMS', 'United States', '3', 'Management Support', 'Email', 'Test Boss', 'boss@example.com', 'Management Support; shift schedule not provided. Vendor queue: Test_SubK_US.'),
    M('Exeo Global', 'APJ', 'Turkey', '1', '1st', 'Phone', 'Test Vic', '+91 80 0000 0001', 'Vendor queue: Istanbul only.'),
    M('Exeo Global', 'APJ', 'All', '1', 'Dispatch', 'Phone', 'Exeo dispatch', '+65 6000 0001', '24 hours'),
    M('Exeo Global', 'APJ', 'All', '1', 'Dispatch', 'Email', 'Exeo dispatch', 'dispatch@exeo.example', '24 hours'),
    M('Exeo Global', 'APJ', 'All', '2', '2nd', 'SFDC queue', 'Exeo manager', 'Exeo_SG', 'Mon–Fri')],
  'VM Team Schedule': [['Month', 'Name', 'Theater', 'Level', 'Phone', 'Email', 'Teams', 'Note', ...Array.from({ length: 31 }, (_, i) => String(i + 1))],
    [null, 'Test Lucy', 'AMS', '1st', '+63 900 000 0001', null, null, 'Weekly reference: Sun–Thu.', ...Array(31).fill(null)]],
  'Weekly Shift Reference': team(), 'Embedded Operational Flows': [['Operational flow diagrams'], [null]]
}, other());
module.exports = { book, old };
