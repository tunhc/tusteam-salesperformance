// =====================================================================
// Market tab — Market Intelligence (Daily / PIC view + Managerial view)
// Loaded after v2.js / v3.js; shares their globals (sb, ROWS, V2.h, V3).
//
// Flow: Portfolio → Product line → Spec → SKU / ASIN
//   Managerial: scope bar · portfolio hero (verdict sentence, market mosaic: width = market size, orange = Yes4All
//               share, dashed tick = share of the comparison period; KPI ribbon) · Quality of growth (Market
//               Opportunity Map + growth gap bars) · Portfolio scorecard · Deep dive card (verdict, brand share bar,
//               KPI ribbon) · Market mix by spec · Competitive landscape · Giá → CM3
//   Daily/PIC : line hero (verdict, brand share bar, KPI ribbon) · Action center · Sales mix theo spec ·
//               Giá theo tuần/tháng · Bảng ASIN (giá Keepa, BSR, rating) · Competitor price-drop alerts
//   Report rules: orange is Yes4All only, competitors are slate / brand colours, green / red mark change only;
//               every section title states its finding, computed from the same numbers as the charts.
//
// Data:
//   h10_asin_weekly + market_asins   units + doanh thu theo tuần của từng ASIN từ Helium 10 Market Tracker
//                             (tools/h10_import.py): nguồn số bán thị trường duy nhất của mọi line. Hosted: RPC
//                             market_h10_catalog_v2 / market_h10_batch_v2, lưu IndexedDB tới lần import sau;
//                             localhost: file export. Spec + fulfillment của ASIN: market_asins.attrs / ful.
//                             (Các bảng file nghiên cứu market_variation*, market_brand_monthly, market_asin_weekly,
//                             market_tables / reports không còn được đọc.)
//   keepa_prices              Buy Box hiện tại / TB 30 ngày / TB 90 ngày, ai giữ Buy Box (Amazon / không phải Amazon),
//                             giá Amazon, giá New thấp nhất, BSR, rating
//   keepa_rank_daily          BSR theo ngày của ASIN Yes4All (lưu từ 14/12/2026, thêm 1 ngày mỗi ngày)
//   keepa_products / keepa_daily / keepa_deals   Keepa API (tools/keepa_pull.mjs), mọi ASIN của danh sách:
//                             snapshot mới hơn của file export, giá / BSR / "bought in past month" theo ngày từ 2023,
//                             deal (giảm giá, lightning deal, coupon) có bắt đầu – kết thúc và trạng thái ẩn.
//   sales_daily (RPC) + skus  GMV, Ads, Promo, CM3 ước tính của SKU Yes4All
//   cm3_inputs() (RPC)        cost stack V9.8 cho máy tính Giá → CM3
// Whatever these sources cannot answer is shown as "Pending data integration" /
// "Data unavailable", never as an estimated number: lịch sử Keepa API khi bảng chưa có, market data của
// product line chưa có số bán Helium 10.
//
// Scope:  thanh "Phạm vi" (PIC, Main PL, Product line, Kỳ, So với, Exclude SPT) áp dụng cho
//         cả tab. Thanh "Lọc trong product line" (Specs, Market, Y4A SKU) chỉ áp dụng cho
//         các khối của product line đang mở. Spec của ASIN và cấu hình spec lưu trên trình duyệt.
// =====================================================================
(function(){
'use strict';
const root = window;
const MKT = root.MKT = {};
const H = () => root.V2.h;
const el = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isNum = v => typeof v === 'number' && Number.isFinite(v);
const sum = (a, f) => a.reduce((s, x) => s + (f ? f(x) : x), 0);
const median = a => { const v = a.filter(isNum).sort((x, y) => x - y); return v.length ? (v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2) : NaN; };
const natCmp = (a, b) => String(a).localeCompare(String(b), undefined, {numeric:true});

// ---------------------------------------------------------------- config
// Market product line → the team's SKUs (rows of ROWS), for lines whose SKUs the Yes4All ASINs of the list do not
// all cover. The first rule that matches a SKU keeps it, so the narrower rule goes first.
const LINE_SKUS = {
  'Tricep Ropes':           r => r.mainPL === 'Tricep Ropes',
  'Soft Kettlebells':       r => r.subPL === 'Kettlebell Soft',
  '3-Handle Kettlebells':   r => r.mainPL === 'Special Shape Kettlebells',
  'Adjustable Kettlebells': r => r.mainPL === 'Adjustable Kettlebells',
  'Cement Dumbbells':       r => r.subPL === 'Cement Dumbbell' || r.mainPL === 'Cement - Adjustable Dumbbells',
  'Adjustable Dumbbells':   r => r.mainPL === 'Adjustable Dumbbells' && r.subPL === 'Dumbbell Adjustable',
  'Neoprene Dumbbells':     r => /neoprene/i.test(r.subPL || ''),
  'Balance Pads':           r => r.mainPL === 'Standard Balance Pads',
  'Ankle Balance Boards':   r => r.mainPL === 'Rocker Wooden Balance Board',
};
// Research files whose brand × month "revenue" figure is really units (checked against internal sales:
// it matches Yes4All units, not GMV). These lines are shown in units and kept out of the $ totals.
// key, wording, months ('ytd' = January to the last month of the source), button text
const PERIODS = [['1M', '1 tháng', 1, '1M'], ['3M', '3 tháng', 3, '3M'], ['6M', '6 tháng', 6, '6M'], ['YTD', 'YTD', 'ytd', 'YTD'], ['12M', '1 năm', 12, '1 Year'], ['24M', '2 năm', 24, '2 Years'], ['36M', '3 năm', 36, '3 Years']];
const CHART_GRAINS = {auto:'Tự động', day:'Ngày', week:'Tuần', month:'Tháng', quarter:'Quý', year:'Năm'};
const DAILY_ESTIMATE = 'Ước tính: số bán và doanh thu tuần chia đều cho 7 ngày (tuần thiếu ngày thì chia theo số ngày của nguồn).';
const UNM = 'Chưa gắn';
const DROP = 0.05;          // Buy Box thấp hơn giá tham chiếu từ 5% mới tính là giảm giá
// Compare against the local exports on localhost, or add ?market-source=supabase to preview hosted data there.
const MARKET_REMOTE = !/^(localhost|127\.0\.0\.1)$/.test(location.hostname) || new URLSearchParams(location.search).get('market-source') === 'supabase';
const MARKET_LOCAL_DIR = 'local-data/';
const LS = {state:'mk-state-v1', schema:'mk-spec-schema-v1', map:'mk-asin-map-v1', grain:'mk-chart-grain'};
// Colours: Yes4All luôn là cam; 2 đối thủ lớn nhất xanh dương / xanh lá; còn lại thang xám-xanh.
const C = {y4a:'#E86A10', c1:'#2a78d6', c2:'#1baf7a', rest:['#7A8AA0', '#9A86C9', '#C9A227', '#4FA3A5', '#C77B93', '#93A1B4', '#B4BDCB', '#CBD2DC'], other:'#A3ACB8',
  good:'#1E8E5A', bad:'#D64545', warn:'#B8860B', navy:'#002859', ink:'#1B2733', muted:'#66707C', line:'#E4E5E6'};
const RAMP = ['#DCE8F8', '#BDD5F2', '#9CC0EA', '#78A8E0', '#5590D6', '#2a78d6', '#1F5FB0', '#174A8C', '#0F3668', '#002859'];
const CAT = ['#2a78d6', '#1baf7a', '#eda100', '#7C3AED', '#e87ba4', '#0891b2', '#8FA65B', '#B84E00', '#66707C', '#C3CAD4'];
const SWATCH = {black:'#2B3440', red:'#D64545', blue:'#2a78d6', green:'#1baf7a', pink:'#F08BB4', purple:'#9A6BD8', yellow:'#EFC94C', orange:'#F28C38', grey:'#9AA3AF', gray:'#9AA3AF', white:'#E9E4D6', brown:'#8B5E3C'};
// Strategy = quality of growth: Share Δ × Δ CM3 % so với kỳ so sánh của chính product line
const QUAD = {
  scale:  {label:'Scale',                 desc:'Share ↑ · CM3 % cải thiện',                        col:'#1E8E5A', bg:'#E7F5EE'},
  trade:  {label:'Đổi margin lấy share',  desc:'Share ↑ · CM3 % giảm nhưng CM3 $ tăng',            col:'#0F766E', bg:'#E0F4F1'},
  buy:    {label:'Mua share lỗ',          desc:'Share ↑ · CM3 % và CM3 $ cùng giảm → rà giá / ads', col:'#B8860B', bg:'#FBF3DF'},
  invest: {label:'Đầu tư thêm',           desc:'Share ↓ · CM3 % cải thiện → còn dư địa giành share', col:'#1F5FBF', bg:'#E6EEFB'},
  fix:    {label:'Có vấn đề',             desc:'Share ↓ · CM3 % giảm → chẩn đoán trước khi đầu tư', col:'#D64545', bg:'#FBEAEA'},
};
const KDEF = {
  'Total market size': '<b>Tổng market size</b> = Σ doanh thu của mọi brand theo Helium 10 (hoặc ước tính Keepa ở line gắn nhãn Keepa), cộng các product line trong phạm vi. Mỗi line tính trên N tháng gần nhất mà nguồn của line đó có dữ liệu.',
  'Market growth': '<b>Tăng trưởng thị trường</b> = market size kỳ này ÷ kỳ so sánh − 1 (kỳ liền trước cùng độ dài, hoặc cùng kỳ năm trước).',
  'Y4A market share': '<b>Share theo doanh thu</b> = doanh thu Yes4All ÷ tổng doanh thu các brand theo cùng nguồn thị trường (Helium 10), cùng phạm vi và kỳ.',
  'Market share': '<b>Share theo doanh thu</b> = doanh thu Yes4All ÷ doanh thu thị trường của product line, sau khi áp bộ lọc trong product line. Hạng = thứ tự doanh thu giữa các brand.',
  'Share change': '<b>Thay đổi share</b> = share kỳ này − share kỳ so sánh, đơn vị điểm % (pp). Âm = Yes4All tăng chậm hơn thị trường.',
  'Y4A growth': '<b>Tăng trưởng Yes4All</b> = doanh thu Yes4All kỳ này ÷ kỳ so sánh − 1, lấy từ cùng nguồn thị trường (Helium 10) để so được với Market growth.',
  'CM3 % (Y4A)': '<b>CM3 %</b> = CM3 $ ÷ GMV của các SKU Yes4All thuộc product line (sales nội bộ, cùng các tháng với market data). CM3 ước tính = units × CM3/unit (cost stack V9.8, chưa marketing) − Ads × 0.985 − Promo. Chỉ tính SKU có cost stack.',
  'Revenue opportunity': '<b>Doanh thu hụt so với đà thị trường</b> = Σ (share kỳ so sánh − share kỳ này) × market size kỳ này, chỉ cộng các product line đang mất share. Tính ở giá thị trường, chưa phải doanh thu ghi nhận hay lợi nhuận.',
  'Price index': '<b>Chỉ số giá</b> = ASP Yes4All ÷ ASP thị trường × 100 (ASP = doanh thu ÷ units). Trên 100 = Yes4All bán đắt hơn mặt bằng.',
  'Xu hướng trong kỳ': '<b>Nửa sau so với nửa đầu kỳ</b> = units (hoặc doanh thu khi nguồn không có units) của nửa sau ÷ nửa đầu − 1.',
  'Giảm giá đối thủ': '<b>Tín hiệu giảm giá</b> = số ASIN đối thủ có Buy Box hiện tại (Keepa) thấp hơn trung bình 90 ngày từ 5%. Chưa phân biệt coupon / lightning deal.',
};

// ---------------------------------------------------------------- CSS (design tokens of index.html)
const css = document.createElement('style');
css.textContent = `
.mk-scope{border-left:4px solid var(--navy);padding:9px 14px;margin-bottom:6px;gap:8px 10px}
/* selects share the row: each field starts from a small basis and grows, so the bar stays on one line
   down to about 1050 px of content and wraps tidily below that */
.mk-scope .fld{min-width:0}
#mkScope select{min-width:0;width:100%;max-width:none}
.mk-scope .f-pic{flex:1 1 84px;max-width:170px}
.mk-scope .f-main{flex:1 1 100px;max-width:210px}
.mk-scope .f-line{flex:2 1 140px;max-width:300px}
.mk-scope .f-cmp{flex:0 1 110px}
.mk-scope .fld.key select{border-color:#FFC38F;background:#FFF8F2;font-weight:700}
.mk-scope label.mk-chk{text-transform:none;letter-spacing:0;font-size:12.5px;font-weight:600;color:var(--ink);align-self:flex-end}
.mk-under{display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap;margin:0 2px 12px;font-size:11.5px;color:var(--muted)}
.mk-under b{color:var(--navy)}
.mk-chk{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--ink);cursor:pointer;padding:7px 0;white-space:nowrap;text-transform:none;letter-spacing:0}
.mk-fresh{margin-left:auto;display:flex;gap:6px;flex-wrap:wrap;align-self:center;justify-content:flex-end}
.mk-src{font-size:10.5px;font-weight:700;border-radius:6px;padding:2px 7px;background:#EEF1F5;color:var(--muted);white-space:nowrap}
.mk-src b{color:var(--ink)}
.mk-src.old{background:var(--amber-bg);color:#6B5300}
.mk-local{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;background:#F7F8FA;border:1px dashed #C9D3E0;border-radius:10px;padding:8px 12px;margin-bottom:12px}
.mk-local .cap{font-size:11px;color:var(--muted);line-height:1.3;max-width:170px}
.mk-local .cap b{display:block;color:var(--navy);font-size:11.5px}
.mk-fg{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mk-fg>span{font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.4px}
.mk-dd{position:relative}
.mk-dd>button{border:1px solid var(--line);background:#fff;border-radius:8px;padding:5px 10px;font:600 12px inherit;font-family:inherit;color:var(--ink);cursor:pointer;white-space:nowrap}
.mk-dd>button:hover{border-color:var(--orange)}
.mk-dd.on>button{background:#FFF3EA;border-color:var(--orange);color:var(--orange-dark)}
.mk-dd .n{display:inline-block;min-width:16px;padding:0 5px;border-radius:9px;background:var(--orange);color:#fff;font-size:10px;font-weight:800;text-align:center;margin-left:3px}
.mk-menu{display:none;position:absolute;top:calc(100% + 4px);left:0;z-index:60;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow-lg);padding:6px;min-width:220px;max-height:330px;overflow:auto}
.mk-dd.open .mk-menu{display:block}
.mk-menu label{display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:6px;cursor:pointer;font-size:12.3px;white-space:nowrap}
.mk-menu label:hover{background:#FFF3EA}
.mk-menu label em{margin-left:auto;font-style:normal;color:var(--muted);font-size:11px;padding-left:12px}
.mk-menu label.zero{opacity:.45}
.mk-menu .hint{font-size:11px;color:var(--muted);padding:3px 8px 6px;border-bottom:1px solid var(--line);margin-bottom:4px;white-space:normal;max-width:250px}
.mk-menu .clr{width:100%;margin-top:4px}
.mk-tags{display:flex;flex-wrap:wrap;gap:6px;align-items:center;flex-basis:100%;padding-top:8px;border-top:1px dashed #C9D3E0}
.mk-tagx{border:1px solid #FFC38F;background:#FFF3EA;color:#8A3D00;border-radius:14px;padding:2px 9px;font:600 11.5px inherit;font-family:inherit;cursor:pointer}
.mk-tagx span{margin-left:6px;opacity:.6}
.mk-link{border:0;background:none;padding:0;color:var(--navy);font:700 11.5px inherit;font-family:inherit;text-decoration:underline;cursor:pointer}
.mk-link.warn{color:var(--amber)}
/* Daily: filter panel of the product line, grouped like the research reports (period, specs, market, Y4A SKU) */
.mk-fpanel{margin-bottom:12px;padding:12px 14px}
.mk-fpanel .ftop{display:flex;align-items:center;gap:8px 18px;flex-wrap:wrap;margin-bottom:10px}
.mk-fpanel .ftop h3{margin:0;font-size:14px}
.mk-fpanel .ftop .hint{margin:0}
.mk-fgrid{display:flex;flex-wrap:wrap;gap:10px;align-items:stretch}
.mk-fgrp{border:1px solid var(--line);border-radius:10px;padding:8px 12px 10px;background:#FAFBFC;min-width:0}
.mk-fgrp .gt{display:flex;align-items:center;gap:10px;font-size:10.5px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--navy);margin-bottom:6px}
.mk-fgrp .gt .mk-link{text-transform:none;letter-spacing:0;font-size:11px;margin-left:auto}
.mk-fgrp .gc{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:flex-end}
.mk-fi{display:flex;flex-direction:column;gap:3px;min-width:0}
.mk-fi>small{font-size:10.5px;color:var(--muted);font-weight:700;white-space:nowrap}
.mk-fi .mk-dd>button{min-width:118px;max-width:190px;display:flex;justify-content:space-between;align-items:center;gap:8px;text-align:left;font-weight:600}
.mk-fi .mk-dd>button .v{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-fi .mk-dd>button .c{color:var(--muted);font-size:10px}
.mk-fpanel .pr{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.mk-fpanel .pr .lb{font-size:10.5px;font-weight:800;letter-spacing:.4px;text-transform:uppercase;color:var(--navy)}
.mk-fpanel .pr .hint{margin:0;font-size:11.5px}
.mk-ffoot{display:flex;gap:8px 12px;align-items:center;flex-wrap:wrap;margin-top:10px;font-size:12px;color:var(--muted)}
.mk-ffoot b{color:var(--ink)}
.mk-ffoot .mk-tags{flex-basis:auto;padding:0;border:0}
.mk-exp{margin-left:auto;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
.mk-exp:disabled{opacity:.5;cursor:not-allowed}
.mk-exp:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
#mkDeals th:has(.mk-deal-sort){padding:0}
.mk-deal-sort{width:100%;padding:8px 10px;border:0;background:transparent;color:inherit;font:inherit;text-align:inherit;cursor:pointer;white-space:nowrap}
.mk-deal-sort:hover{background:#ffffff1c}
.mk-deal-sort:focus-visible{outline:2px solid #fff;outline-offset:-3px}
.mk-sub{display:flex;align-items:center;gap:8px 12px;flex-wrap:wrap;margin:14px 0 2px;padding-top:10px;border-top:1px solid var(--line)}
.mk-sub h4{margin:0;font-size:13px;color:var(--navy)}
.mk-sub.first{margin-top:0;padding-top:0;border-top:0}
.mk-sub .cv-btn:disabled{opacity:.5;cursor:not-allowed;border-style:dashed}
.mk-i{position:relative;display:inline-grid;place-items:center;width:13px;height:13px;border-radius:50%;border:1px solid #A3ACB8;color:var(--muted);font:italic 700 9px/1 Georgia,serif;margin-left:5px;cursor:help;text-transform:none;vertical-align:1px}
.mk-i:hover,.mk-i:focus{border-color:var(--orange);color:var(--orange);outline:none}
.mk-pop{display:none;position:absolute;z-index:70;top:18px;left:-10px;width:290px;padding:9px 11px;border-radius:9px;background:var(--navy);color:#E8EEF7;font:400 12px/1.5 Calibri,Segoe UI,Roboto,Arial,sans-serif;font-style:normal;letter-spacing:0;text-transform:none;text-align:left;white-space:normal;box-shadow:var(--shadow-lg)}
.mk-pop b{color:#fff}
.mk-i:hover .mk-pop,.mk-i:focus .mk-pop{display:block}
.mk-ribbon .tile:nth-child(n+5) .mk-pop{left:auto;right:-10px}
.mk-i.r .mk-pop{left:auto;right:-10px}
.mk-i.u .mk-pop{top:auto;bottom:18px}
/* explanation behind an "i" next to a title instead of a long hint line */
.mk-tt{display:flex;align-items:center;min-width:0}
.mk-tt>h3,.mk-tt>h4{margin:0}
.mk-ib:empty{display:none}
.mk-ib .mk-pop{width:340px}
.mk-ch h2 .mk-i{vertical-align:2px}
.mk-note{font-size:11.5px;color:var(--muted);margin-top:6px;display:flex;align-items:center}
.mk-up{color:var(--green)} .mk-dn{color:var(--red)} .mk-mut{color:var(--muted)} .mk-warn{color:var(--amber)} .mk-y4a{color:#C2540A}
.mk-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:6px}
.mk-head h3{margin:0 0 2px}
.mk-head .hint{margin:0}
.mk-ctl{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.mk-ctl select{border:1px solid var(--line);border-radius:8px;padding:5px 8px;font:12px inherit;font-family:inherit;background:#fff;color:var(--ink)}
.mk-ctl label{font-size:11px;color:var(--muted);font-weight:700}
.mk-ctl .cv-btn:disabled{opacity:.5;cursor:not-allowed;border-style:dashed}
#mkDealAdd .btn{display:inline-flex;align-items:center;gap:4px}
.mk-upd:empty{display:none}.mk-upd{margin-top:8px;text-align:right}
.mk-strip{display:flex;flex-wrap:wrap;border:1px solid var(--line);border-radius:10px;margin:6px 0 8px;background:#FAFBFC}
.mk-strip>div{flex:1 1 120px;padding:6px 12px;border-right:1px solid var(--line);min-width:0}
.mk-strip>div:last-child{border-right:0}
.mk-strip small{display:block;font-size:10.5px;color:var(--muted);font-weight:700}
.mk-strip b{font-size:15px;color:var(--navy);font-variant-numeric:tabular-nums}
.mk-strip span{font-size:10.5px;color:var(--muted);margin-left:5px}
.mk-strip .dl{font-size:10.5px;color:var(--muted);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-strip .dl em{font-style:normal;font-weight:800;margin-right:4px}
.mk-strip .dl b{font-size:10.5px;color:var(--ink)}
/* Kỳ: the period in use next to the buttons, and the calendar popup of the custom range */
.mk-prng{font-size:11.5px;color:var(--muted);margin-left:8px;white-space:nowrap;font-variant-numeric:tabular-nums}
.mk-prng b{color:var(--navy)}
#mkPeriodW{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px 0}
.mk-calpop{position:fixed;z-index:80;width:310px;background:#fff;border:1px solid var(--line);border-radius:10px;box-shadow:var(--shadow-lg);padding:12px 14px}
.mk-calpop h4{margin:0 0 9px;font-size:13px;color:var(--navy)}
.mk-calpop .ps{display:flex;flex-wrap:wrap;gap:6px}
.mk-calpop .ps .cv-btn{flex:0 0 auto}
.mk-calpop .sep{margin:12px 0 7px;padding-top:10px;border-top:1px solid var(--line);font-size:10.5px;font-weight:800;color:var(--navy);text-transform:uppercase;letter-spacing:.4px}
.mk-pbtn{display:inline-flex;align-items:center;gap:0;border:1px solid var(--line);background:#fff;border-radius:8px;padding:6px 10px;font:inherit;font-size:12.5px;color:var(--ink);cursor:pointer;white-space:nowrap}
.mk-pbtn b{color:var(--navy);font-weight:800}
.mk-pbtn .car{color:var(--muted);margin-left:7px;font-size:10px}
.mk-pbtn:hover,.mk-pbtn[aria-expanded="true"]{border-color:var(--orange);background:#FFF8F2}
.mk-pbtn:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.mk-calpop .row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.mk-calpop label{display:flex;flex-direction:column;gap:3px;font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.3px}
.mk-calpop input{font:inherit;font-size:12.5px;font-weight:400;padding:5px 6px;border:1px solid var(--line);border-radius:7px;text-transform:none;letter-spacing:0;color:var(--ink)}
.mk-calpop .pv{margin:10px 0 0;font-size:12px;color:var(--ink);line-height:1.45}
.mk-calpop .pv.bad{color:var(--red)}
.mk-calpop .nt{margin:4px 0 0;font-size:11px;color:var(--muted);line-height:1.4}
.mk-calpop .cact{display:flex;justify-content:flex-end;gap:6px;margin-top:11px}
.mk-calpop .btn:disabled{opacity:.5;cursor:not-allowed}
.mk-pending{border:1px dashed #C9D3E0;border-radius:10px;background:repeating-linear-gradient(135deg,#FAFBFC 0 10px,#F4F6F9 10px 20px);padding:16px 18px;color:var(--muted);font-size:12px;text-align:center}
.mk-pending b{display:block;color:var(--navy);font-size:12.5px;margin-bottom:2px}
.mk-pill{display:inline-block;font-size:10.5px;font-weight:800;border-radius:6px;padding:1px 7px;white-space:nowrap}
.mk-pill.pend{background:#EEF1F5;color:var(--muted);border:1px dashed #B9C2CE}
.mk-pill.new{background:var(--green-bg);color:var(--green)} .mk-pill.act{background:#FFF0E2;color:#B84E00} .mk-pill.end{background:#EEF1F5;color:var(--muted)}
.mk-legend{display:flex;flex-wrap:wrap;gap:5px;justify-content:center;margin-top:4px}
#mkBarLegend{justify-content:flex-start;margin:2px 0 0}
.mk-lg{border:1px solid var(--line);border-left:5px solid;border-radius:5px;background:#fff;font:600 11.5px inherit;font-family:inherit;padding:2px 8px;cursor:pointer;color:var(--ink)}
.mk-lg em{font-style:normal;color:var(--muted);margin-left:4px;font-weight:400}
.mk-lg.off{opacity:.4;text-decoration:line-through}
.mk-lg button{border:0;background:none;color:var(--muted);cursor:pointer;padding:0 0 0 6px;font-size:11px}
.mk-acts{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}
.mk-alert{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border:1px solid var(--line);border-top:3px solid #C9D3E0;border-radius:10px;background:#FAFBFC;font-size:12.3px;min-width:0}
.mk-alert.red{border-top-color:var(--red);background:#FFFBFB} .mk-alert.amber{border-top-color:#D9A520} .mk-alert.green{border-top-color:var(--green)}
.mk-alert i{flex:none;width:20px;height:20px;border-radius:6px;display:grid;place-items:center;font-style:normal;font-weight:900;font-size:12px}
.mk-alert.red i{background:var(--red-bg);color:var(--red)} .mk-alert.amber i{background:var(--amber-bg);color:var(--amber)} .mk-alert.green i{background:var(--green-bg);color:var(--green)} .mk-alert.gray i{background:#EEF1F5;color:var(--muted)}
.mk-alert b{display:block;color:var(--ink)}
.mk-alert span{color:var(--muted);font-size:11.8px}
.mk-tbl{max-height:372px}
.mk-tbl tr.y4a td{background:#FFF8F2}
.mk-tbl td small{color:var(--muted)}
.mk-tbl .mk-remove-col{width:1%;padding-inline:7px;text-align:center}
.mk-tbl .mk-remove-asin{display:inline-grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:4px;background:transparent;color:var(--red);cursor:pointer;vertical-align:middle}
.mk-tbl .mk-remove-asin:hover:not(:disabled),.mk-tbl .mk-remove-asin:focus-visible{background:#FDECEC}
.mk-tbl .mk-remove-asin:focus-visible{outline:2px solid var(--red);outline-offset:1px}
.mk-tbl .mk-remove-asin:disabled{color:var(--muted);cursor:wait}
.mk-mixbar{display:flex;align-items:center;gap:8px}
.mk-mixbar span{display:block;height:9px;background:#C9D3E0;border-radius:5px;overflow:hidden;min-width:2px;flex:none}
.mk-mixbar i{display:block;height:100%;background:${C.y4a}}
.mk-q{display:inline-block;padding:2px 8px;border-radius:6px;font-weight:800;font-size:11px;white-space:nowrap}
#mkScore tr.cur td{background:#FFF3EA}
#mkScore tr.cur td:first-child{box-shadow:inset 4px 0 0 var(--orange)}
#mkScore td.pend{color:var(--muted);font-size:11.5px;text-align:center;background:#FAFBFC}
.mk-deep{scroll-margin-top:150px;margin-top:28px;border-left:5px solid var(--navy)}
.mk-deep .top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}
.mk-calc{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:16px;align-items:start}
.mk-cards{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px;margin:8px 0 12px}
.mk-cards>div{border:1px solid var(--line);border-radius:10px;padding:7px 11px;min-width:0}
.mk-cards>div.key{border-color:#FFC38F;background:#FFF8F2}
.mk-cards small{display:block;font-size:10.5px;color:var(--muted);font-weight:700}
.mk-cards b{font-size:18px;color:var(--navy);font-variant-numeric:tabular-nums;line-height:1.35}
.mk-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 10px}
.mk-form .fld{display:flex;flex-direction:column;gap:3px;min-width:0}
.mk-form .wide{grid-column:1/-1}
.mk-form .two{grid-column:span 2}
.mk-form label{font-size:10.5px;font-weight:800;color:var(--muted);text-transform:uppercase;letter-spacing:.4px}
.mk-form input,.mk-form select{border:1px solid var(--line);border-radius:8px;padding:7px 9px;font:12.5px inherit;font-family:inherit;width:100%;background:#fff;color:var(--ink)}
.mk-price{display:flex;align-items:center;gap:10px}
.mk-price input[type=range]{flex:1;accent-color:var(--orange);padding:0;border:0}
.mk-price input[type=number]{width:96px;font-weight:800;font-size:14px}
.mk-bep{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:4px}
.mk-bep button{font:600 11.5px inherit;font-family:inherit;padding:3px 10px;border-radius:14px;border:1px dashed var(--lc);color:var(--lc);background:#fff;opacity:.6;cursor:pointer}
.mk-bep button.on{opacity:1;border-style:solid;font-weight:800}
.mk-cost{max-height:300px;overflow:auto;border:1px solid var(--line);border-radius:10px;margin-top:10px}
.mk-cost table{font-size:12px}
.mk-cost thead th{background:#F4F6F9;color:var(--navy);cursor:default;text-transform:none;font-size:11.5px;padding:6px 10px}
.mk-cost td{padding:4px 10px;white-space:nowrap}
.mk-cost tr.tot td{position:sticky;bottom:0;background:#fff;font-weight:800;box-shadow:inset 0 2px 0 var(--navy)}
.mk-drawer-bg{position:fixed;inset:0;background:rgba(0,20,45,.45);z-index:260}
.mk-drawer{position:fixed;top:0;right:0;bottom:0;width:min(1060px,100vw);background:#fff;z-index:261;display:flex;flex-direction:column;box-shadow:-12px 0 40px rgba(0,40,89,.25)}
.mk-dr-head{display:flex;justify-content:space-between;align-items:flex-start;padding:16px 20px 8px}
.mk-dr-head h3{margin:2px 0 0;font-size:17px;color:var(--navy);font-weight:900}
.mk-dr-tabs{display:flex;gap:4px;padding:0 20px;border-bottom:1px solid var(--line)}
.mk-dr-tabs button{border:0;border-bottom:3px solid transparent;background:none;padding:9px 12px;color:var(--muted);font:700 12.5px inherit;font-family:inherit;cursor:pointer}
.mk-dr-tabs button.on{color:var(--orange-dark);border-bottom-color:var(--orange)}
.mk-dr-body{padding:14px 20px 0;overflow:auto;flex:1}
.mk-prog{display:flex;align-items:center;gap:12px;font-size:12.5px}
.mk-prog .bar{flex:1;max-width:300px;height:8px;background:#EEF1F5;border-radius:6px;overflow:hidden}
.mk-prog .bar span{display:block;height:100%;background:var(--green)}
.mk-tools{display:flex;gap:12px;align-items:center;margin:10px 0;flex-wrap:wrap}
.mk-tools input[type=search]{flex:1;max-width:320px;border:1px solid var(--line);border-radius:8px;padding:7px 10px;font:12.5px inherit;font-family:inherit}
.mk-bulk{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#FFF3EA;border:1px solid #FFC38F;padding:7px 12px;border-radius:8px;margin-bottom:10px;font-size:12.5px}
.mk-bulk select,.mk-map select{border:1px solid var(--line);border-radius:7px;padding:4px 6px;font:12px inherit;font-family:inherit;max-width:150px;background:#fff}
.mk-map td{white-space:normal;vertical-align:top;padding:6px 8px}
.mk-map select.miss,.mk-map details.miss summary{border-color:#E0B64A;background:var(--amber-bg);color:#6B5300}
.mk-map select.ed,.mk-map details.ed summary{box-shadow:inset 3px 0 0 var(--orange)}
.mk-map details summary{list-style:none;cursor:pointer;border:1px solid var(--line);border-radius:7px;padding:4px 8px;font-size:12px;background:#fff;white-space:nowrap}
.mk-map details summary::-webkit-details-marker{display:none}
.mk-map details div{margin-top:4px;border:1px solid var(--line);border-radius:8px;padding:4px;background:#fff}
.mk-map details label{display:flex;gap:7px;padding:3px 6px;font-size:12px;white-space:nowrap;cursor:pointer}
.mk-scard{border:1px solid var(--line);border-radius:10px;padding:12px;margin-bottom:10px}
.mk-scard .top{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.mk-scard select{border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:12.5px inherit;font-family:inherit;background:#fff;color:var(--ink)}
.mk-scard input[type=text]{border:1px solid var(--line);border-radius:8px;padding:7px 10px;font:12.5px inherit;font-family:inherit}
.mk-scard .nm{flex:1;font-weight:800;min-width:160px}
.mk-scard .note{width:100%}
.mk-chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:9px 0}
.mk-chips span{display:inline-flex;align-items:center;background:#EEF1F5;border-radius:14px;padding:2px 3px 2px 10px;font-size:12px}
.mk-chips span button{border:0;background:none;color:var(--muted);cursor:pointer;padding:0 6px}
.mk-chips input{border:1px dashed #B9C2CE !important;border-radius:14px !important;padding:3px 10px !important;min-width:190px}
.mk-dr-foot{position:sticky;bottom:0;background:#fff;display:flex;gap:8px;justify-content:flex-end;align-items:center;padding:10px 0 14px;border-top:1px solid var(--line);margin-top:6px}
.mk-dr-foot span{margin-right:auto;font-size:12px}
.mk-dr-foot #mkDrSave{font-weight:700}
.mk-g2{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:14px;align-items:stretch}
.mk-g2>.card{margin-bottom:14px}
.mk-g2.even{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}
#view-mk .card{margin-bottom:14px}
@media (max-width:1280px){.mk-ribbon{grid-template-columns:repeat(3,minmax(0,1fr))}.mk-ribbon .tile:nth-child(3n) .mk-pop{left:auto;right:-10px}.mk-ribbon .tile:nth-child(3n+1){border-left:0;padding-left:24px}.mk-ribbon .tile:nth-child(n+4){border-top:1px solid var(--line)}.mk-cards{grid-template-columns:repeat(3,minmax(0,1fr))}}
/* deep dive: market mix table beside the landscape chart only while the Managerial view is wide enough
   (measured on the view itself, so the dashboard's left menu is accounted for) */
#mkMgr{container-type:inline-size}
.mk-mixrow{align-items:start}
@container (max-width:1180px){.mk-mixrow{grid-template-columns:minmax(0,1fr)}}
#mkMix th,#mkMix td{padding:7px 8px}
#mkMix td small{margin-left:5px;color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums}
@media (max-width:1100px){.mk-g2,.mk-g2.even,.mk-calc{grid-template-columns:minmax(0,1fr)}}
@media (max-width:760px){.mk-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.mk-verdict{font-size:21px}.mk-form{grid-template-columns:1fr 1fr}.mk-form .two{grid-column:1/-1}}

/* ---------------- report layer: orange = Yes4All only, slate / brand colours = competitors, green / red = change only */
#view-mk{--y4a:#E86A10;--y4a-ink:#C2540A;--comp:#D5DCE5;--comp-h:#BCC7D4}
#view-mk .card{border-radius:14px;box-shadow:0 1px 2px rgba(0,40,89,.05),0 6px 18px rgba(0,40,89,.04);padding:18px 20px}
#view-mk .card h3{font-size:14.5px;font-weight:700;line-height:1.3}
.mk-path{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11.5px;font-weight:700;color:var(--muted);margin-bottom:6px}
.mk-path span+span::before{content:'›';margin-right:6px;color:#B4BDCB;font-weight:400}
.mk-path span:last-child{color:var(--navy)}
.mk-verdict{margin:0 0 8px;font-size:27px;line-height:1.2;font-weight:700;color:var(--navy);letter-spacing:-.25px;text-wrap:balance}
.mk-verdict .nm{white-space:nowrap}
.mk-verdict .y{color:var(--y4a-ink)}
.mk-verdict .mk-up,.mk-verdict .mk-dn{font-weight:700}
.mk-lede{margin:0;font-size:13.5px;line-height:1.6;color:var(--ink);max-width:110ch}
.mk-lede b{color:var(--navy)}
.mk-hero{padding:22px 24px 0 !important;overflow:visible}
.mk-hero-title{display:flex;align-items:baseline;gap:10px}
.mk-hero-title .mk-i{width:18px;height:18px;margin:0;font-size:11px}
.mk-hero-title .mk-i:focus-visible,.mk-hstat .mk-i:focus-visible{outline:2px solid var(--orange);outline-offset:2px}
.mk-hero-title .mk-pop,.mk-hstat .mk-pop{width:min(290px,calc(100vw - 24px))}
.mk-hsummary{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.mk-hstat{flex:1 1 175px;min-width:0;padding:9px 12px;border:1px solid var(--line);border-radius:9px;background:#F7F9FC}
.mk-hstat.line{flex-basis:240px}
.mk-hstat-label{font-size:11.5px;font-weight:700;color:var(--muted)}
.mk-hstat-value{display:flex;align-items:baseline;gap:4px 9px;flex-wrap:wrap;margin-top:3px;font-size:18px;line-height:1.25;font-weight:800;font-variant-numeric:tabular-nums}
.mk-hstat-value .name{color:var(--navy);font-size:13px;overflow-wrap:anywhere}
.mk-hstat small{display:block;margin-top:3px;color:var(--muted);font-size:11.5px}
.mk-numeric-tip-row{display:flex;align-items:baseline;justify-content:space-between;gap:6px 12px;padding:2px 0}
.mk-numeric-tip-row b{flex-shrink:0;text-align:right;font-variant-numeric:tabular-nums}
.mk-pop .mk-numeric-tip-row .mk-up{color:#8FE5BA}
.mk-pop .mk-numeric-tip-row .mk-dn{color:#FFB3BC}
.mk-hero .mk-ribbon{margin:18px -24px 0}
/* KPI ribbon: one band with hairline dividers instead of a card per number */
.mk-ribbon{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));border-top:1px solid var(--line)}
.mk-ribbon .tile{background:none;border:0;border-left:1px solid var(--line);border-radius:0;box-shadow:none;padding:12px 18px 14px;overflow:visible}
.mk-ribbon .tile:first-child{border-left:0;padding-left:24px}
.mk-ribbon .tile .k{text-transform:none;letter-spacing:0;font-size:11.5px;font-weight:700;color:var(--muted)}
.mk-ribbon .tile .v{font-size:23px;line-height:1.15;margin-top:5px;font-weight:800}
.mk-ribbon .tile .v small{font-size:13px;font-weight:700;color:var(--muted)}
.mk-ribbon .tile.off .v{color:#A3ACB8;font-size:13px;font-weight:700;padding:6px 0 3px}
.mk-ribbon.n4{grid-template-columns:repeat(4,minmax(0,1fr))}
/* chapter header: drill path + the finding as the title */
/* section dividers: same look as the Inventory tab (navy bar on the left, bold title, one line of context) */
.mk-ch{margin:28px 0 12px;padding:2px 0 2px 12px;border-left:4px solid var(--navy)}
.mk-ch h2{margin:0;font-size:15px;line-height:1.3;font-weight:900;color:var(--navy);letter-spacing:.2px;text-wrap:balance}
.mk-ch p{margin:2px 0 0;font-size:11.5px;color:var(--muted);max-width:120ch}
/* market mosaic: column width = market size, orange = Yes4All share, dashed tick = share of the comparison period */
.mk-mosaic{display:grid;grid-template-columns:34px minmax(0,1fr);gap:0 8px;margin-top:20px}
.mk-mos-y{position:relative;height:240px;font-size:10.5px;color:var(--muted);text-align:right}
.mk-mos-y span{position:absolute;right:0;transform:translateY(50%)}
.mk-mos{position:relative;display:flex;gap:3px;height:240px}
.mk-mos::after{content:'';position:absolute;inset:0;pointer-events:none;background:repeating-linear-gradient(to top,transparent 0 calc(25% - 1px),rgba(255,255,255,.75) calc(25% - 1px) 25%)}
.mk-mc{position:relative;flex:1 1 0;min-width:12px;background:var(--comp);border:0;border-radius:5px 5px 0 0;padding:0;cursor:pointer;font:inherit;transition:background .15s}
.mk-mc:hover,.mk-mc:focus-visible{background:var(--comp-h);outline:none}
.mk-mc:focus-visible{box-shadow:0 0 0 2px var(--orange)}
.mk-mc.cur{box-shadow:inset 0 0 0 2px var(--navy)}
.mk-mc .fill{position:absolute;inset:0;border-radius:inherit;overflow:hidden}
.mk-mc .fill i{position:absolute;left:0;right:0;bottom:0;background:var(--y4a);transform-origin:bottom}
.mk-mc .fill u{position:absolute;left:0;right:0;height:0;border-top:2px dashed var(--navy);opacity:.75;z-index:1}
.mk-mc .fill b{position:absolute;left:0;right:0;text-align:center;font-size:12.5px;font-weight:800;color:var(--y4a-ink);z-index:2;font-variant-numeric:tabular-nums;white-space:nowrap}
.mk-mc .fill b.in{color:#fff}
.mk-mc .mk-pop{top:calc(100% + 8px);left:0;width:min(290px,calc(100vw - 24px));padding:11px 13px;pointer-events:none}
.mk-mc:hover,.mk-mc:focus-visible{z-index:3}
.mk-mc:hover .mk-pop,.mk-mc:focus-visible .mk-pop{display:block}
.mk-mosaic-tip-title{display:block;font-size:14px;overflow-wrap:anywhere}
.mk-mosaic-tip-meta{display:block;margin:3px 0 6px;color:#C3D3E7}
.mk-mos-x{display:flex;gap:3px;margin-top:7px;grid-column:2}
.mk-mos-x div{flex:1 1 0;min-width:12px;overflow:hidden;font-size:11.5px;line-height:1.3}
.mk-mos-x b{display:block;color:var(--ink);font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-mos-x span{display:block;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.mk-mos-x .cur b{color:var(--navy);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}
.mk-key{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:11.5px;color:var(--muted);margin:12px 0 0 42px}
.mk-key i{display:inline-block;width:11px;height:11px;border-radius:3px;vertical-align:-1px;margin-right:5px}
.mk-key u{display:inline-block;width:16px;border-top:2px dashed var(--navy);vertical-align:3px;margin-right:5px}
.mk-anim .mk-mc i,.mk-anim .mk-share i{animation:mkGrow .9s cubic-bezier(.2,.7,.2,1) both}
.mk-anim .mk-share i{animation-name:mkGrowX}
@keyframes mkGrow{from{transform:scaleY(0)}}
@keyframes mkGrowX{from{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){.mk-anim .mk-mc i,.mk-anim .mk-share i{animation:none}}
/* brand share bar of one product line (also the colour key of its charts) */
.mk-share{margin-top:16px}
.mk-share .bar{position:relative;display:flex;height:30px;border-radius:7px;overflow:hidden;background:#EEF1F5}
.mk-share .bar span{position:relative;min-width:2px;border-right:2px solid #fff}
.mk-share .bar span:last-child{border-right:0}
.mk-share .bar i{position:absolute;inset:0;transform-origin:left}
.mk-share .bar u{position:absolute;top:-4px;bottom:-4px;width:0;border-left:2px dashed var(--navy);z-index:2}
.mk-share .lab{display:flex;margin-top:6px}
.mk-share .lab div{min-width:2px;overflow:hidden;padding-right:6px;font-size:11.5px;line-height:1.3}
.mk-share .lab b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mk-share .lab span{color:var(--muted);font-variant-numeric:tabular-nums;white-space:nowrap}
/* growth gap: one bar per line from the centre (right = Yes4All grows faster than the market) */
.mk-gb{display:grid;grid-template-columns:minmax(90px,150px) minmax(0,1fr) 62px;align-items:center;gap:10px;padding:5px 6px;border-radius:6px;cursor:pointer;font-size:12.3px}
.mk-gb:hover,.mk-gb:focus-visible{background:#FFF3EA;outline:none}
.mk-gb.cur{background:#FFF3EA;box-shadow:inset 4px 0 0 var(--orange)}
.mk-gb .nm{font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mk-gb .tr{position:relative;height:12px;background:#EEF1F5;border-radius:4px}
.mk-gb .tr i{position:absolute;top:0;bottom:0;border-radius:3px}
.mk-gb b{text-align:right;font-variant-numeric:tabular-nums}
.mk-gb small{grid-column:2/4;color:var(--muted);font-size:11px;margin-top:-4px}
/* growth gap: faster and slower halves of equal height, each scrolls; the map card next to it sets the height */
.mk-gapc{display:flex;flex-direction:column}
.mk-gapc>#mkGap{flex:1 1 auto;display:flex;flex-direction:column}
.mk-gapw{position:relative;flex:1 1 auto;min-height:340px;margin-top:8px}
.mk-gaps{position:absolute;inset:0;display:grid;grid-template-rows:minmax(0,1fr) minmax(0,1fr);gap:10px}
.mk-gaps>section{display:flex;flex-direction:column;min-height:0;border:1px solid var(--line);border-radius:8px;overflow:hidden}
.mk-gaps h4{display:flex;justify-content:space-between;gap:8px;margin:0;padding:6px 10px;font-size:12px;font-weight:700;background:#F7F9FB;border-bottom:1px solid var(--line)}
.mk-gaps h4.up{color:#1E8E5A}.mk-gaps h4.dn{color:#D64545}
.mk-gaps h4 span{color:var(--muted);font-weight:600}
.mk-gapl{flex:1 1 auto;min-height:0;overflow:auto;padding:4px}
.mk-gapl .mk-gb{padding:3px 6px;row-gap:6px}
.mk-gapn{margin-top:8px;font-size:12px;color:var(--muted)}
.mk-gapn summary{cursor:pointer;font-weight:600}
.mk-gapn[open] .v2-note{margin-top:4px}
.mk-gapl .mk-empty{padding:10px;color:var(--muted);font-size:12px}
@media (max-width:1100px){.mk-gapw{min-height:620px}}
/* share bar inside the scorecard */
#view-mk thead th{z-index:3}   /* sticky header stays above positioned cells (share bars) while the table scrolls */
.mk-sb{display:inline-block;position:relative;width:64px;height:7px;background:#EEF1F5;border-radius:4px;vertical-align:1px;margin-right:7px}
.mk-sb i{position:absolute;left:0;top:0;bottom:0;background:var(--y4a);border-radius:4px}
.mk-sb u{position:absolute;top:-3px;bottom:-3px;width:0;border-left:2px solid var(--navy)}
#mkScore td,#mkScore th{padding-top:8px;padding-bottom:8px}
@media (max-width:1100px){.mk-ribbon .tile .v{font-size:20px}.mk-mos,.mk-mos-y{height:200px}}
@media (max-width:760px){.mk-ribbon,.mk-ribbon.n4{grid-template-columns:repeat(2,minmax(0,1fr))}.mk-ribbon .tile:nth-child(odd){border-left:0;padding-left:24px}.mk-ribbon .tile:nth-child(n+3){border-top:1px solid var(--line)}}
`;
document.head.appendChild(css);

// ---------------------------------------------------------------- formatters
const f$ = v => H().f$(v), f$2 = v => H().f$2(v), fN = v => H().fN(v), fP = (v, d) => H().fP(v, d);
const pp = v => !isNum(v) ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + 'pp';
const pc = v => !isNum(v) ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%';
const sgn = (v, inv) => !isNum(v) || Math.abs(v) < 1e-9 ? 'mk-mut' : (v > 0) !== !!inv ? 'mk-up' : 'mk-dn';
const usd = v => !isNum(v) ? '—' : (v < 0 ? '−' : v > 0 ? '+' : '') + f$(Math.abs(v));
const mLab = m => H().mLabel(m);
const dmy = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '—';
const mAdd = (m, n) => H().addMonths(m.slice(0, 8) + '01', n);
const fSz = (l, v) => (l && l.unitOnly ? fN(v) + ' units' : f$(v));   // market size of a line in the unit of its source
const pending = (title, need) => `<div class="mk-pending"><b>${esc(title)}</b>${need}</div>`;
const amz = asin => `<a data-pid="${esc(asin)}" href="https://www.amazon.com/dp/${encodeURIComponent(asin)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" style="color:inherit;text-decoration:none;border-bottom:1px dashed currentColor">${esc(asin)}</a>`;
const info = (html, lab) => (html ? `<span class="mk-i" tabindex="0" role="button" aria-label="${lab || 'Giải thích'}">i<span class="mk-pop" role="tooltip">${html}</span></span>` : '');
const setInfo = (id, txt, isHtml) => { const e = el(id); if(e) e.innerHTML = info(isHtml ? txt : esc(txt || '')); };
// keep the popup on screen: open to the left / upwards near the edges
function popPlace(ev){
  const i = ev.target.closest && ev.target.closest('.mk-i, .mk-mc'); if(!i) return;
  const p = i.querySelector('.mk-pop'); if(!p) return;
  if(i.classList.contains('mk-mc') || i.closest('.mk-hero-title, .mk-hsummary')){
    const a = i.getBoundingClientRect(), {width, height} = p.getBoundingClientRect();
    if(!width) return;
    const x = Math.max(12, Math.min(a.left + (a.width - width) / 2, innerWidth - width - 12));
    const y = a.top - height - 8 >= 12 ? a.top - height - 8 : Math.max(12, Math.min(a.bottom + 8, innerHeight - height - 12));
    p.style.left = (x - a.left) + 'px';
    p.style.top = (y - a.top) + 'px';
    return;
  }
  i.classList.remove('r', 'u'); const b = p.getBoundingClientRect(), a = i.getBoundingClientRect();
  if(b.right > innerWidth - 12) i.classList.add('r');
  if(b.bottom > innerHeight - 12 && a.top > b.height + 24) i.classList.add('u');
}
const tile = (k, v, d, off) => `<div class="tile${off ? ' off' : ''}"><div class="k">${esc(k)}${KDEF[k] ? `<span class="mk-i" tabindex="0" role="button" aria-label="Định nghĩa ${esc(k)}">i<span class="mk-pop" role="tooltip">${KDEF[k]}</span></span>` : ''}</div><div class="v">${v}</div><div class="d">${d || ''}</div></div>`;
const seg = (id, items, cur, attr) => `<div class="cv-toggle" id="${id}" role="group">${items.map(([v, l, dis, tip]) => `<button type="button" class="cv-btn${v === cur ? ' active' : ''}" data-${attr || 'v'}="${esc(v)}"${dis ? ' disabled' : ''}${tip ? ` title="${esc(tip)}"` : ''}>${l}</button>`).join('')}</div>`;

// ---------------------------------------------------------------- state
const S = {
  view:'daily', pic:'', main:'', line:'', mline:'', period:{daily:'3M', managerial:'3M'}, range:{daily:null, managerial:null}, cmp:'prev', nospt:true, liveOnly:true,
  sel:{},                       // local filters per line: {lineKey: {dimKey: Set}}
  openDD:null,
  bar:{stack:null, metric:'units', view:'size', asp:true, hidden:new Set(), sub:'asp', grain:'auto'},
  tbl:{k:'units', d:-1}, deal:{f:'active', sort:'disc', dir:1},
  map:'quality', score:{k:'size', d:-1}, mix:{dim:null, metric:'rev'}, land:'scatter', focusBrand:null,
  calc:null, bep:null,
  dr:{open:false, tab:'map', q:'', only:false, picked:new Set(), openMulti:null, draft:null, msg:''},
};
const D = {ready:false, loading:null, err:null, vr:[], bm:[], aw:[], vm:[], reports:[], keepa:new Map(), keepaAt:null, rank:new Map(), rankDays:[], srank:new Map(), kp:new Map(), kx:{ok:false, meta:null, prod:new Map(), deals:[]}, int:null, intLoading:null, intLast:null, intFirst:null, lines:[], rowsRef:null};
let SCHEMA = {}, OVR = {};
try { SCHEMA = JSON.parse(localStorage.getItem(LS.schema) || '{}') || {}; OVR = JSON.parse(localStorage.getItem(LS.map) || '{}') || {}; } catch(e){ SCHEMA = {}; OVR = {}; }
try { const st = JSON.parse(localStorage.getItem(LS.state) || 'null'); if(st){ ['view', 'line', 'mline', 'cmp'].forEach(k => { if(typeof st[k] === 'string') S[k] = st[k]; }); if(typeof st.liveOnly === 'boolean') S.liveOnly = st.liveOnly; if(st.period) Object.assign(S.period, st.period); if(st.range) ['daily', 'managerial'].forEach(v => { const r = st.range[v]; if(r && /^\d{4}-\d{2}-\d{2}$/.test(r.from) && /^\d{4}-\d{2}-\d{2}$/.test(r.to) && r.from <= r.to) S.range[v] = r; }); } } catch(e){}
try { const grain = localStorage.getItem(LS.grain); if(Object.hasOwn(CHART_GRAINS, grain)) S.bar.grain = grain; } catch(e){}
['daily', 'managerial'].forEach(v => { if((S.period[v] === 'custom' && !S.range[v]) || (S.period[v] !== 'custom' && !PERIODS.some(p => p[0] === S.period[v]))) S.period[v] = '3M'; });
// the view is picked in the left menu (Market › Daily · PIC view / Managerial view): market.html?view=…
const VIEWS = {daily:'Daily · PIC view', managerial:'Managerial view'};
{ const qv = new URLSearchParams(location.search).get('view'); if(VIEWS[qv]) S.view = qv; }
if(!VIEWS[S.view]) S.view = 'daily';
// menu highlight, breadcrumb and URL follow the view, only while Market is the open tab: a render that
// finishes after the user moved to another tab (data still loading) must not light Market up next to it
function syncNav(){
  if(window.DASH_TAB !== 'mk') return;
  document.querySelectorAll('#dRail a[data-mkv]').forEach(a => { const on = a.dataset.mkv === S.view; a.classList.toggle('on', on); if(on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  const cr = document.getElementById('dCrumb'); if(cr) cr.innerHTML = `Market <i>/</i> <b>${VIEWS[S.view]}</b>`;
  const u = new URL(location.href); if(u.searchParams.get('view') !== S.view){ u.searchParams.set('view', S.view); history.replaceState(history.state, '', u); }
}
function setView(v){
  if(!VIEWS[v]) return; const ch = S.view !== v; S.view = v; S.openDD = null; saveState(); syncNav();
  const app = document.getElementById('dApp'); if(app) app.classList.remove('open');
  return ch ? refresh().then(() => window.scrollTo({top:0, behavior:'smooth'})) : Promise.resolve();
}
function saveState(){ try { localStorage.setItem(LS.state, JSON.stringify({view:S.view, line:S.line, mline:S.mline, cmp:S.cmp, liveOnly:S.liveOnly, period:S.period, range:S.range})); } catch(e){} }
// Kỳ: a preset (the last n months / weeks each source has) or a custom range picked on the calendar
const isCustom = v => S.period[v || S.view] === 'custom' && !!S.range[v || S.view];
const daysIn = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
// months a custom range covers for at least half of their days (monthly sources); at least the month it covers most
function rangeMonths(v, rr){
  const r = rr || S.range[v || S.view]; if(!r) return [];
  const out = []; let best = null, bestD = 0;
  for(let m = r.from.slice(0, 8) + '01'; m <= r.to; m = mAdd(m, 1)){
    const end = addDaysIso(mAdd(m, 1), -1), d = daysIn(r.from > m ? r.from : m, r.to < end ? r.to : end);
    if(d * 2 >= daysIn(m, end)) out.push(m);
    if(d > bestD){ bestD = d; best = m; }
  }
  return out.length ? out : best ? [best] : [];
}
const fixedM = v => (isCustom(v) ? rangeMonths(v) : null);
const isYtd = v => S.period[v || S.view] === 'YTD' && !isCustom(v);
const periodN = v => (isCustom(v) ? Math.max(1, rangeMonths(v).length) : (PERIODS.find(p => p[0] === S.period[v || S.view]) || PERIODS[1])[2]);
const periodL = v => (isCustom(v) ? dmy(S.range[v || S.view].from) + ' – ' + dmy(S.range[v || S.view].to) : (PERIODS.find(p => p[0] === S.period[v || S.view]) || PERIODS[1])[1]);
const CAL_ICON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" style="vertical-align:-2px;margin-right:5px"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>';
const shortRange = r => dmy(r.from).slice(0, 5) + ' – ' + dmy(r.to);
// first and last day any market source covers (bounds of the calendar)
function dataSpan(){
  if(D._span) return D._span;
  let lo = '9999', hi = '0000';
  D.lines.forEach(l => { if(l.weeks && l.weeks.length){ lo = l.weeks[0] < lo ? l.weeks[0] : lo; const e = addDaysIso(l.weeks[l.weeks.length - 1], 6); hi = e > hi ? e : hi; }
    if(l.months && l.months.length){ lo = l.months[0] < lo ? l.months[0] : lo; const e = addDaysIso(mAdd(l.months[l.months.length - 1], 1), -1); hi = e > hi ? e : hi; } });
  return (D._span = lo < hi ? {min:lo, max:hi} : {min:'', max:''});
}
function calOpen(v, btn){
  const pop = el('mkCalPop'), r = isCustom(v) ? S.range[v] : (S.lastRange && S.lastRange[v]) || null, sp = dataSpan();
  S.cal = {v, a:btn.id}; btn.setAttribute('aria-expanded', 'true');
  el('mkCalPs').innerHTML = PERIODS.map(p => `<button type="button" class="cv-btn${!isCustom(v) && S.period[v] === p[0] ? ' active' : ''}" data-pset="${p[0]}">${p[3]}</button>`).join('');
  ['mkCalFrom', 'mkCalTo'].forEach(id => { el(id).min = sp.min; el(id).max = sp.max; });
  el('mkCalFrom').value = r ? r.from : ''; el('mkCalTo').value = r ? r.to : '';
  el('mkCalTitle').textContent = 'Kỳ · ' + VIEWS[v];
  pop.hidden = false; calPlace(); calPreview(); el('mkCalFrom').focus();
}
const calClose = () => { const pop = el('mkCalPop'); if(pop) pop.hidden = true; if(S.cal && el(S.cal.a)) el(S.cal.a).setAttribute('aria-expanded', 'false'); S.cal = null; };
function calPlace(){
  const pop = el('mkCalPop'), b = S.cal && el(S.cal.a);
  if(!b || !b.offsetParent) return calClose();
  const r = b.getBoundingClientRect();
  pop.style.top = Math.min(r.bottom + 6, innerHeight - pop.offsetHeight - 8) + 'px'; pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
}
// what the range becomes once rounded to the buckets of the data, before applying it
function calPreview(){
  if(!S.cal) return;
  const f = el('mkCalFrom').value, t = el('mkCalTo').value, ok = !!f && !!t && f <= t, pv = el('mkCalPv'), v = S.cal.v;
  el('mkCalOk').disabled = !ok; pv.classList.toggle('bad', !!f && !!t && !ok);
  if(!ok){ pv.textContent = f && t ? 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.' : 'Chọn ngày bắt đầu và ngày kết thúc.'; el('mkCalNt').textContent = ''; return; }
  const ms = rangeMonths(v, {from:f, to:t}), l = lineBy(S.line), days = daysIn(f, t);
  if(v === 'daily' && l && l.kind === 'asin' && days <= 100){
    const wk = l.weeks.filter(w => w >= addDaysIso(f, -3) && w <= addDaysIso(t, -3));
    pv.innerHTML = wk.length ? `Sẽ tính trên <b>${wk.length} tuần</b>: ${dmy(wk[0])} – ${dmy(addDaysIso(wk[wk.length - 1], 6))}` : `<span class="mk-warn">${esc(l.name)} không có tuần nào trong kỳ này.</span>`;
    el('mkCalNt').textContent = 'Tuần được tính khi có ≥ 4 ngày trong kỳ';
  } else {
    pv.innerHTML = `Sẽ tính trên <b>${ms.length} tháng</b>: ${winLabel(ms)}`;
    el('mkCalNt').textContent = 'Tháng được tính khi kỳ phủ ≥ nửa tháng';
  }
}
function calApply(){
  const f = el('mkCalFrom').value, t = el('mkCalTo').value; if(!S.cal || !f || !t || f > t) return;
  const v = S.cal.v; S.period[v] = 'custom'; S.range[v] = {from:f, to:t}; calClose(); saveState(); refresh();
}
// the Kỳ buttons of a view: the presets, then the calendar
const periodBtn = (v, id) => { const p = PERIODS.find(x => x[0] === S.period[v]), lab = isCustom(v) ? shortRange(S.range[v]) : p ? p[3] : '3M';
  return `<button type="button" class="mk-pbtn" id="${id}" data-pmenu="${v}" aria-haspopup="dialog" aria-expanded="false">${CAL_ICON}<b>${esc(lab)}</b><span class="car" aria-hidden="true">▾</span></button>`; };
const cmpL = () => S.cmp === 'yoy' ? 'cùng kỳ năm trước' : 'kỳ liền trước';

// ---------------------------------------------------------------- brands
const isPlan = b => /npd|\(rrp\)/i.test(String(b || ''));
const isY4A = b => /yes4all|y4a/i.test(String(b || '')) && !isPlan(b);
const brandName = b => isY4A(b) ? 'Yes4All' : String(b || '').trim();
const isSpt = r => /SPT/i.test((r && r.channel) || '');

// ---------------------------------------------------------------- data
async function loadCore(){
  const h = H();
  D.marketErrors = [];
  // Market sales come from Helium 10 only (readH10); the research-file tables are no longer read.
  const results = await Promise.allSettled([
    h.selectPar('keepa_prices', null, ['asin']).catch(e => { console.warn('keepa_prices', e); return []; }),
    loadMarketCatalog(), readH10(), loadKeepaApi(),
  ]);
  const failed = results.find(r => r.status === 'rejected');
  if(failed) throw failed.reason;
  const [kp, list, helium] = results.map(r => r.value);
  D.vr = []; D.bm = []; D.aw = []; D.vm = []; D.reports = [];
  D.keepa = new Map(kp.map(r => [r.asin, r]));
  mergeKeepaProducts();
  if(MARKET_REMOTE) D.kx.attrs = D.marketAsins;
  loadH10(list, helium);
  D.keepaAt = [...D.keepa.values()].reduce((m, r) => (r.keepa_updated_at && String(r.keepa_updated_at) > m ? String(r.keepa_updated_at) : m), '') || null;
  D.ready = true;
}
async function loadMarketCatalog(){
  D.marketLines = new Map();
  D.marketAsins = new Map();
  D.marketAsinRemovals = null;
  try {
    const [asins, lines, removals] = await Promise.all([
      KX.rows('market_asins', ['product_line', 'asin']),
      MARKET_REMOTE ? KX.rows('market_lines', ['product_line']) : [],
      H().selectPar('market_asin_removals', null, ['product_line', 'asin']).catch(e => { marketLoadError('ASIN đã loại', e); return null; }),
    ]);
    D.marketLines = new Map(lines.map(r => [r.product_line, r]));
    if(removals){
      D.marketAsinRemovals = new Map();
      removals.forEach(r => rememberRemovedMarketAsin(r.product_line, r.asin));
    }
    const list = asins.filter(r => r.product_line && r.asin && r.active !== false && D.marketLines.get(r.product_line)?.active !== false
      && !isRemovedMarketAsin(r.product_line, r.asin));
    list.forEach(r => {
      if(!D.marketAsins.has(r.product_line)) D.marketAsins.set(r.product_line, new Map());
      D.marketAsins.get(r.product_line).set(r.asin, r);
    });
    return list;
  } catch(e){ marketLoadError('Danh sách ASIN', e); return []; }
}
function rememberRemovedMarketAsin(line, asin){
  if(!D.marketAsinRemovals.has(line)) D.marketAsinRemovals.set(line, new Set());
  D.marketAsinRemovals.get(line).add(asin);
}
const isRemovedMarketAsin = (line, asin) => !!D.marketAsinRemovals?.get(line)?.has(asin);
function marketLoadError(source, error){
  D.marketErrors.push(source);
  console.warn('Market: ' + source, error);
}
async function marketRpc(name, args){
  const {data, error} = await sb.rpc(name, args);
  if(error) throw error;
  if(data == null) throw new Error('Không có dữ liệu hoặc tài khoản chưa có quyền Market.');
  return data;
}
const KX = {
  async rows(table, keys, build){
    if(MARKET_REMOTE) return H().selectPar(table, build, keys);
    const r = await fetch(MARKET_LOCAL_DIR + table + '.json', {cache:'no-store'});
    if(!r.ok) throw new Error(table + ': ' + r.status);
    return r.json();
  },
  // from = first day needed ('' = the whole history); the local files always hold the whole history
  async daily(asins, from){
    if(MARKET_REMOTE){
      const calls = [];
      for(let i = 0; i < asins.length; i += 40){
        const batch = asins.slice(i, i + 40);
        calls.push(() => marketRpc('market_keepa_daily_v2', {p_asins:batch, p_from:from || null}));
      }
      const parts = await pooled(calls, 3, 2);
      // v2: a = ASIN, d0 = first day, o = day offsets, b = BSR, s = Sub Rank, p = price (lowest New, else Buy Box)
      return parts.flat().flatMap(r => { const t0 = Date.parse(r.d0 + 'T00:00:00Z');
        return r.o.map((o, i) => ({asin:r.a, day:new Date(t0 + o * 864e5).toISOString().slice(0, 10), bsr:r.b[i], sub:r.s ? r.s[i] : null, price:r.p[i]})); });
    }
    const per = await pooled(asins.map(a => () => fetch(MARKET_LOCAL_DIR + 'keepa_daily/' + a + '.json', {cache:'no-store'}).then(r => (r.ok ? r.json() : [])).then(rows => rows.map(o => ({asin:a, ...o, sub:o.sub_rank ?? null, price:o.new ?? o.buybox ?? null}))).catch(() => [])), 8, 1);
    return per.flat();
  },
};
async function loadKeepaApi(){
  const recent = new Date(Date.now() - 30 * 864e5).toISOString();
  D.kx = {ok:false, meta:null, prod:new Map(), deals:[], asked:new Map(), pending:new Map(), monthly:new Map(), attrs:new Map()};
  try {
    const [meta, prod, deals] = await Promise.all([
      MARKET_REMOTE ? null : KX.rows('keepa_meta'),
      KX.rows('keepa_products', ['asin']),
      KX.rows('keepa_deals', ['asin', 'type', 'start_utc'], q => q.or('end_utc.is.null,end_utc.gte.' + recent)),
    ]);
    const lastFetch = prod.map(p => p.fetched_at).filter(Boolean).sort().pop();
    Object.assign(D.kx, {ok:true, meta:meta || (lastFetch ? {built_at:lastFetch, deal_pct:10} : null), prod:new Map(prod.map(p => [p.asin, p])), deals});
  } catch(e){ marketLoadError('Keepa', e); }
  if(MARKET_REMOTE) return;
  // Monthly estimate and research-folder specs in the local exports.
  if(D.kx.ok) try { (await KX.rows('keepa_monthly')).forEach(r => { if(!D.kx.monthly.has(r.asin)) D.kx.monthly.set(r.asin, []); D.kx.monthly.get(r.asin).push(r); }); }
  catch(e){ console.info('keepa_monthly not available:', e.message); }
  // specs of the ASINs noted from the research folder (lines without a research table in Supabase): product line → asin → row
  try { (await KX.rows('market_asin_attrs')).forEach(r => { if(!D.kx.attrs.has(r.product_line)) D.kx.attrs.set(r.product_line, new Map()); D.kx.attrs.get(r.product_line).set(r.asin, r); }); }
  catch(e){ console.info('market_asin_attrs not available:', e.message); }
}
// Keep the newer snapshot of each ASIN, in the keepa_prices shape.
function mergeKeepaProducts(){
  D.kx.prod.forEach(p => {
    const k = D.keepa.get(p.asin), at = p.keepa_last_update;
    if(!root.V2.keepaApiNewer(p, k)) return;
    D.keepa.set(p.asin, {asin:p.asin, sku:k ? k.sku : null, buybox_current:p.buybox ?? null, buybox_30d:p.buybox_avg30 ?? null, buybox_90d:p.buybox_avg90 ?? null,
      buybox_seller: p.buybox == null ? null : p.buybox_is_amazon ? 'Amazon' : 'No Amazon', amazon_current:p.amazon ?? null, new_current:p.new ?? null,
      new_avg30:p.new_avg30 ?? null, new_avg90:p.new_avg90 ?? null,
      sales_rank:p.bsr ?? null, rating:p.rating ?? null, rating_count:p.reviews ?? null, keepa_updated_at:at || null, src:'api'});
  });
}
// Helium 10 weekly sales per ASIN (tools/h10_import.py), read like the Keepa API tables. They become research-style
// weekly rows (market_asin_weekly shape) of each product line the ASIN list puts the ASIN in (the ASIN list already leaves
// out removed ASINs). Rows with dup_of (a variation family's estimate repeated on a sibling) are counted once, on the sibling kept.
const H10_SRC = 'Số bán tuần từng ASIN, ước tính của Helium 10 Market Tracker. Tuần cắt ngang 2 tháng chia theo số ngày; ASIN con trùng số variation family chỉ tính một lần.';
const H10_BATCH_SIZE = 160, H10_PARALLEL = 4;
// The series stay in IndexedDB under the catalog's version: a repeat visit downloads only the catalog until a
// new Helium 10 import (or a change of the ASIN list) changes the version. The catalog call itself checks
// membership, so a cached copy is only used for someone allowed to read it.
const H10_IDB = {db:'mk-cache', store:'kv', key:'h10-v2'};
function idbReq(mode, fn){
  return new Promise((ok, fail) => {
    if(!root.indexedDB) return fail(new Error('IndexedDB unavailable'));
    const open = indexedDB.open(H10_IDB.db, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(H10_IDB.store);
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const db = open.result, tx = db.transaction(H10_IDB.store, mode), req = fn(tx.objectStore(H10_IDB.store));
      tx.oncomplete = () => { db.close(); ok(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); fail(tx.error); };
    };
  });
}
async function readH10(){
  try {
    if(MARKET_REMOTE){
      const {asins, version, meta} = await marketRpc('market_h10_catalog_v2');
      let series = null;
      try { const c = await idbReq('readonly', s => s.get(H10_IDB.key)); if(c && c.version === version) series = c.series; }
      catch(e){ console.info('Market: Helium 10 cache not read:', e.message); }
      if(!series){
        const calls = [];
        for(let i = 0; i < asins.length; i += H10_BATCH_SIZE){
          const batch = asins.slice(i, i + H10_BATCH_SIZE);
          calls.push(() => marketRpc('market_h10_batch_v2', {p_asins:batch}));
        }
        series = (await pooled(calls, H10_PARALLEL, 2)).flat();
        idbReq('readwrite', s => s.put({version, series}, H10_IDB.key)).catch(e => console.info('Market: Helium 10 cache not saved:', e.message));
      }
      return {meta, asins:series};
    }
    const [rows, meta] = await Promise.all([KX.rows('h10_asin_weekly'), KX.rows('h10_meta').catch(() => null)]);
    return {rows, meta};
  } catch(e){ marketLoadError('Helium 10', e); return null; }
}
function loadH10(list, helium){
  D.h10n = 0;
  D.h10meta = null;
  D.y4List = new Map();
  list.forEach(r => {
    if(r.role !== 'Yes4All') return;
    if(!D.y4List.has(r.product_line)) D.y4List.set(r.product_line, new Set());
    D.y4List.get(r.product_line).add(r.asin);
  });
  if(!list.length || !helium) return;
  try {
    const {meta} = helium;
    D.h10meta = meta && meta.period_to ? meta : null;
    const lines = new Map(), y4 = new Set();
    list.forEach(r => { if(!r.product_line || !r.asin) return; if(!lines.has(r.asin)) lines.set(r.asin, new Set()); lines.get(r.asin).add(r.product_line); if(r.role === 'Yes4All') y4.add(r.asin); });
    const add = [];
    const addWeek = (item, week, units, revenue, days, duplicate) => {
      if(duplicate || !(+units > 0) || !(+revenue > 0)) return;
      for(const cat of lines.get(item.asin) || []){
        add.push({category:cat, asin:item.asin, brand:y4.has(item.asin) ? 'Yes4All' : item.brand, title:item.title, week_start:String(week).slice(0, 10),
          price:+revenue / +units, units:+units, days:+days || 7, source:'Helium 10'});
      }
    };
    // v2 rows: a = ASIN, w0 = first week, o = day offsets from w0, d = days (null = all 7), u = units, r = revenue;
    // the server already left out empty weeks and variation duplicates
    if(MARKET_REMOTE) helium.asins.forEach(s => {
      const t0 = Date.parse(s.w0 + 'T00:00:00Z'), item = {asin:s.a, brand:s.b, title:s.t};
      s.o.forEach((o, i) => addWeek(item, new Date(t0 + o * 864e5).toISOString().slice(0, 10), s.u[i], s.r[i], s.d ? s.d[i] : 7, null));
    });
    else helium.rows.forEach(r => addWeek(r, r.week_start, r.units, r.revenue, r.days, r.dup_of));
    D.aw = D.aw.concat(add); D.h10n = add.length;
  } catch(e){ marketLoadError('Helium 10', e); }
}
function loadLegacyRanks(){
  if(!D.legacyRanks) D.legacyRanks = H().selectPar('keepa_rank_daily', null, ['asin', 'day']).then(rows => {
    const days = new Set(D.rankDays);
    rows.forEach(r => {
      const day = String(r.day).slice(0, 10);
      days.add(day);
      if(r.sales_rank == null || !isNum(+r.sales_rank)) return;
      if(!D.rank.has(r.asin)) D.rank.set(r.asin, new Map());
      D.rank.get(r.asin).set(day, +r.sales_rank);
    });
    D.rankDays = [...days].sort();
  }).catch(e => { D.legacyRanks = null; console.warn('keepa_rank_daily', e); });
  return D.legacyRanks;
}
// daily history of the ASINs of a line from the day `from` on ('' = all of it); adds their BSR to D.rank, their
// Sub Rank (rank in the ASIN's own main sub-category) to D.srank and their Keepa price to D.kp. D.kx.asked keeps, per ASIN, the first day already loaded: a longer period loads the rest.
const kxCovers = (a, from) => D.kx.asked.has(a) && (D.kx.asked.get(a) === '' || (from !== '' && D.kx.asked.get(a) <= from));
async function loadKeepaDaily(asins, from = ''){
  if(!D.kx.ok) return;
  await Promise.all(new Set(asins.map(a => D.kx.pending.get(a)).filter(Boolean)));
  const todo = asins.filter(a => D.kx.prod.has(a) && !kxCovers(a, from) && !D.kx.pending.has(a));
  if(todo.length){
    const p = KX.daily(todo, MARKET_REMOTE ? from : '').then(rows => {
      const days = new Set(D.rankDays);
      rows.forEach(r => {
        const day = r.day, price = r.price == null ? NaN : +r.price;
        if(isNum(price) && price > 0){ if(!D.kp.has(r.asin)) D.kp.set(r.asin, new Map()); D.kp.get(r.asin).set(day, price); }
        if(isNum(r.sub) && r.sub > 0){ if(!D.srank.has(r.asin)) D.srank.set(r.asin, new Map()); D.srank.get(r.asin).set(day, r.sub); }
        if(!isNum(r.bsr)) return;
        if(!D.rank.has(r.asin)) D.rank.set(r.asin, new Map());
        const ranks = D.rank.get(r.asin);
        if(!ranks.has(day)) ranks.set(day, r.bsr);
        days.add(day);
      });
      D.rankDays = [...days].sort();
      todo.forEach(a => D.kx.asked.set(a, MARKET_REMOTE ? from : ''));
    }).catch(e => console.warn('keepa_daily', e))
      .finally(() => todo.forEach(a => D.kx.pending.delete(a)));
    todo.forEach(a => D.kx.pending.set(a, p));
  }
  await Promise.all(new Set(asins.map(a => D.kx.pending.get(a)).filter(Boolean)));
}
// Monthly sales of every SKU for the CM3 side of the portfolio. Loaded in the background.
// 27 months back from the current month: enough for a 12-month window compared with the same months a year
// earlier. One month per call (about 0.6 s each), three calls at a time, up to two retries: a year or even a
// quarter in one call can run into the database statement timeout (about 8 s) for signed-in users.
const INT_MONTHS = 27;
async function pooled(calls, par, tries){
  const out = []; let i = 0;
  const one = async k => { for(let t = 1; ; t++){ try { return await calls[k](); } catch(e){ if(t >= tries) throw e; } } };
  const run = async () => { while(i < calls.length){ const k = i++; out[k] = await one(k); } };
  await Promise.all(Array.from({length: Math.min(par, calls.length)}, run));
  return out;
}
function loadInternal(){
  if(D.int) return Promise.resolve();
  if(D.intLoading) return D.intLoading;
  const h = H(), mx = (root.V2.state && root.V2.state.maxDate) || todayISO(), first = mAdd(mx, 1 - INT_MONTHS);
  const calls = [];
  for(let m = first; m <= mx; m = mAdd(m, 1)){
    const end = addDaysIso(mAdd(m, 1), -1), to = end < mx ? end : mx, from = m;
    calls.push(() => h.rpcAll('sales_trend_by_sku', {p_from: from, p_to: to, p_grain: 'month', p_skus: null}));
  }
  D.intLoading = pooled(calls, 3, 3)
    .then(parts => {
      const m = new Map();
      parts.flat().forEach(r => { let b = m.get(r.sku); if(!b) m.set(r.sku, b = new Map()); b.set(String(r.period).slice(0, 10), r); });
      D.int = m; D.intFirst = first;
      // last complete month of internal sales
      const monthEnd = mx.slice(0, 8) + String(H().daysIn(mx)).padStart(2, '0');
      D.intLast = mx === monthEnd ? mx.slice(0, 8) + '01' : mAdd(mx, -1);
    })
    .catch(e => { D.intErr = e; console.warn('market: internal sales', e); })
    .finally(() => { D.intLoading = null; });
  return D.intLoading;
}

// ---------------------------------------------------------------- product lines
// Monthly brand series of a research category: from weekly ASIN rows (price × units), each week spread evenly over its
// days (7, fewer for a week the source clips) so a week across two months counts in both; only months whose every day
// is covered are kept. Else the brand monthly table.
const weekMonths = (ws, d) => { const o = new Map(), t0 = Date.parse(ws + 'T00:00:00Z'); for(let i = 0; i < d; i++){ const m = new Date(t0 + i * 864e5).toISOString().slice(0, 7) + '-01'; o.set(m, (o.get(m) || 0) + 1); } return [...o]; };
// the months of one item week with the share of the week in each: [[month, fraction], ...]
const WKM = new Map(), wkM = (w, o) => { const d = (o && o.d) || 7, k = w + '|' + d; if(!WKM.has(k)) WKM.set(k, weekMonths(w, d).map(([m, n]) => [m, n / d])); return WKM.get(k); };
function monthlyOf(aw, bm){
  const g = new Map();
  if(aw.length){
    const cov = new Map(), seen = new Set(), parts = new Map();
    aw.forEach(r => { const ws = String(r.week_start).slice(0, 10), d = +r.days || 7, k = ws + '|' + d;
      if(!parts.has(k)) parts.set(k, weekMonths(ws, d));
      if(!seen.has(ws)){ seen.add(ws); parts.get(k).forEach(([m, n]) => cov.set(m, (cov.get(m) || 0) + n)); }
      if(!(+r.price > 0)) return;
      const b = brandName(r.brand), u = +r.units || 0, rev = (+r.price) * u;
      parts.get(k).forEach(([m, n]) => { const key = m + '|' + b, e = g.get(key) || {month:m, brand:b, rev:0, units:0}; e.rev += rev * n / d; e.units += u * n / d; g.set(key, e); });
    });
    return [...g.values()].filter(r => (cov.get(r.month) || 0) >= H().daysIn(r.month));
  }
  bm.forEach(r => { const b = brandName(r.brand), k = r.month + '|' + b; const e = g.get(k) || {month:r.month, brand:b, rev:0, units:NaN}; e.rev += +r.revenue || 0; if(r.units != null) e.units = (isNum(e.units) ? e.units : 0) + (+r.units || 0); g.set(k, e); });
  return [...g.values()];
}
function buildLines(){
  const cats = [...new Set([...D.vr, ...D.bm, ...D.aw, ...D.vm, ...D.reports].map(r => r.category).concat([...D.marketAsins.keys()]))].filter(Boolean).sort();
  const claimed = new Set();
  // claim SKUs in the order of LINE_SKUS first, then the remaining categories by the Yes4All ASINs they track
  const order = [...Object.keys(LINE_SKUS).filter(c => cats.includes(c)), ...cats.filter(c => !LINE_SKUS[c])];
  const skuOf = new Map();
  order.forEach(cat => {
    const y4 = new Set(D.aw.filter(r => r.category === cat && isY4A(r.brand)).map(r => r.asin).concat([...((D.y4List && D.y4List.get(cat)) || [])]));
    const rows = ROWS.filter(r => !claimed.has(r.sku) && ((LINE_SKUS[cat] && LINE_SKUS[cat](r)) || (r.asin && y4.has(r.asin))));
    rows.forEach(r => claimed.add(r.sku)); skuOf.set(cat, rows);
  });
  const mk = (key, name, o) => {
    const skus = o.skus || [];
    const pics = new Map(); skus.forEach(r => pics.set(r.pic, (pics.get(r.pic) || 0) + 1));
    return Object.assign({key, name, cat:null, covered:false, kind:'internal', aw:[], bm:[], vr:[], vm:[], monthly:[], months:[], weeks:[], rep:[], skus,
      pics:new Set(pics.keys()), pic:[...pics].sort((a, b) => b[1] - a[1]).map(x => x[0])[0] || '', mains:new Set(skus.map(r => r.mainPL)), items:null}, o);
  };
  const lines = cats.map(cat => {
    const aw = D.aw.filter(r => r.category === cat), bm = D.bm.filter(r => r.category === cat), vr = D.vr.filter(r => r.category === cat), vm = D.vm.filter(r => r.category === cat);
    const monthly = monthlyOf(aw, bm), unitOnly = false; monthly.forEach(r => { r.y4a = r.brand === 'Yes4All'; if(unitOnly) r.units = r.rev; });
    // weekly charts use whole weeks only (a week the source clips at the start or the end of its period is left out there)
    const months = [...new Set(monthly.map(r => r.month))].sort(), weeks = [...new Set(aw.filter(r => !(+r.days < 7)).map(r => r.week_start))].sort();
    const lastM = months[months.length - 1], lastDay = aw.reduce((m, r) => { const e = addDaysIso(String(r.week_start).slice(0, 10), (+r.days || 7) - 1); return e > m ? e : m; }, '');
    const asOf = lastDay || (lastM ? lastM.slice(0, 8) + String(H().daysIn(lastM)).padStart(2, '0') : null);
    return mk(cat, cat, {cat, covered: !!(monthly.length || vr.length), kind: aw.length ? 'asin' : bm.length ? 'brand' : vr.length ? 'snapshot' : 'tables', aw, bm, vr, vm, monthly, months, weeks, asOf,
      src: aw.some(r => r.source === 'Helium 10') ? 'h10' : undefined,
      rep: D.reports.filter(r => r.category === cat), skus: skuOf.get(cat) || [], hasUnits: monthly.some(r => isNum(r.units)), unitOnly,
      snapPeriod: (vr.find(r => r.period) || {}).period || ''});
  });
  // team product lines with no research file yet: internal numbers only
  const rest = new Map(); ROWS.filter(r => !claimed.has(r.sku)).forEach(r => { const a = rest.get(r.mainPL) || []; a.push(r); rest.set(r.mainPL, a); });
  [...rest].sort((a, b) => a[0].localeCompare(b[0])).forEach(([pl, skus]) => lines.push(mk('pl:' + pl, cats.includes(pl) ? pl + ' · SKU ngoài danh sách ASIN Market' : pl, {skus})));
  lines.forEach(l => { if(!l.months.length) keepaMarket(l); l.colors = brandColors(l); });
  // Keepa lines with the very same competitors (e.g. a second team line of one product) are one market: the line with fewer
  // SKUs is left out of the portfolio totals so the market is not counted twice (its own deep dive stays)
  const kxSig = new Map();
  lines.filter(l => l.src === 'keepa').sort((a, b) => b.skus.length - a.skus.length).forEach(l => {
    const sig = [...l.kx.asins].filter(a => !l.skus.some(r => r.asin === a)).sort().join(',');
    if(kxSig.has(sig)) l.kx.dupOf = kxSig.get(sig); else kxSig.set(sig, l.name);
  });
  const hSig = new Map();   // same for Helium 10 lines (e.g. Combo Cable Attachment / Attachments share their competitors)
  lines.filter(l => l.src === 'h10').sort((a, b) => b.skus.length - a.skus.length).forEach(l => {
    const sig = [...new Set(l.aw.filter(r => !isY4A(r.brand)).map(r => r.asin))].sort().join(',');
    if(hSig.has(sig)) l.dupOf = hSig.get(sig); else hSig.set(sig, l.name);
  });
  D.lines = lines; D.rowsRef = ROWS;
}
// Lines with no monthly series in a research file: the market estimated from Keepa (keepa_monthly), by brand and month.
// ASINs = those the Keepa list puts in the line + the team's SKUs. units = Amazon's "bought in past month" averaged over
// the month (a lower bound: about 60% of Helium 10 on Tricep Ropes, while the Yes4All share stayed within a few points),
// rev = units × the month's mean price. Needs at least one competitor with sales, else there is nothing to compare with.
const KEEPA_SRC = 'Ước tính Keepa: bán/tháng Amazon hiển thị (ngưỡng dưới, ~60% Helium 10) × giá TB tháng. Share sát Helium 10, market size thấp hơn thực tế.';
function keepaMarket(l){
  if(!D.kx.ok || !D.kx.monthly || !D.kx.monthly.size) return;
  const own = new Set(l.skus.map(r => r.asin).filter(Boolean)), asins = new Map();
  D.kx.prod.forEach(p => { if(!isRemovedMarketAsin(l.name, p.asin) && String(p.product_lines || '').split('; ').includes(l.name)) asins.set(p.asin, p); });
  own.forEach(a => asins.set(a, D.kx.prod.get(a) || {asin:a}));
  // children of one parent with the same monthly series: Amazon showed the parent's count on each of them, keep one
  const seen = new Set(), drop = new Set();
  asins.forEach((p, a) => { const ms = D.kx.monthly.get(a) || []; if(ms.length < 3 || !p.parent_asin) return; const sig = p.parent_asin + '|' + ms.map(r => r.month + ':' + r.units).join(','); if(seen.has(sig)) drop.add(a); else seen.add(sig); });
  drop.forEach(a => asins.delete(a));
  const g = new Map(); let comp = 0;
  asins.forEach((p, a) => {
    const y4a = own.has(a) || p.role === 'Yes4All' || isY4A(p.brand), b = y4a ? 'Yes4All' : brandName(String(p.list_brand || p.brand || '').split('; ')[0]) || 'Chưa rõ brand';
    const ms = (D.kx.monthly.get(a) || []).filter(r => r.rev > 0); if(!y4a && ms.length) comp++;
    ms.forEach(r => { const k = r.month + '|' + b, e = g.get(k) || {month:r.month, brand:b, rev:0, units:0, y4a}; e.rev += r.rev; e.units += r.units; g.set(k, e); });
  });
  if(!comp) return;
  const monthly = [...g.values()], months = [...new Set(monthly.map(r => r.month))].sort(), last = months[months.length - 1];
  Object.assign(l, {src:'keepa', kx:{asins:new Set(asins.keys()), drop, comp}, monthly, months, covered:true, hasUnits:true, unitOnly:false,
    kind: l.kind === 'internal' || l.kind === 'tables' ? 'brand' : l.kind, asOf: last.slice(0, 8) + String(H().daysIn(last)).padStart(2, '0')});
}
// the Keepa monthly rows of the visible ASINs of a Keepa line (spec and brand filters applied), one per ASIN × month
const keepaObs = (l, items) => items.flatMap(it => (l.kx.asins.has(it.asin) ? D.kx.monthly.get(it.asin) || [] : []).filter(r => r.rev > 0).map(r => ({it, r})));
// One colour per brand of a line, reused by every chart: Yes4All cam, 2 đối thủ lớn nhất xanh, còn lại xám-xanh.
function brandColors(l){
  const tot = new Map();
  const last = l.months.slice(-3), set = new Set(last);
  l.monthly.forEach(r => { if(set.has(r.month)) tot.set(r.brand, (tot.get(r.brand) || 0) + r.rev); });
  if(!tot.size) l.vr.filter(r => r.metric === 'revenue').forEach(r => { const b = brandName(r.brand); tot.set(b, (tot.get(b) || 0) + (+r.value || 0)); });
  const rank = [...tot].filter(([b]) => b !== 'Yes4All').sort((a, b) => b[1] - a[1]).map(x => x[0]);
  const m = new Map([['Yes4All', C.y4a]]);
  rank.forEach((b, i) => m.set(b, i === 0 ? C.c1 : i === 1 ? C.c2 : C.rest[Math.min(i - 2, C.rest.length - 1)]));
  l.brandRank = ['Yes4All', ...rank];
  return m;
}
const colorOf = (l, b) => l.colors.get(b) || (isY4A(b) ? C.y4a : C.other);
const lineBy = key => D.lines.find(l => l.key === key);
// Managerial view › "Ẩn line đã withdrawal": a line counts as live while one Yes4All SKU of it is not discontinued.
// Inactived SKUs are already off ROWS (dashboard.js), so a line whose SKUs were all killed has none left here.
const DEAD_LC = /^(inactiv|withdraw|obsolet|kill|discontinu)/i;
const liveLine = l => l.skus.some(r => !DEAD_LC.test(String(r.lifecycle || '').trim()));
const inScope = l => (!S.pic || l.pics.has(S.pic)) && (!S.main || l.mains.has(S.main));
const scopeLines = () => D.lines.filter(l => inScope(l) && !(S.view === 'managerial' && S.liveOnly && !liveLine(l)));
const y4Skus = l => l.skus.filter(r => !S.nospt || !isSpt(r));

// ---------------------------------------------------------------- windows + stats
// cur = the last n months the source has; prev = the n months before (or the same months a year earlier).
// fixed = the months of a custom range (same months for every source); otherwise the last n months of this source
function windowOf(months, n, cmp, fixed){
  if(!months.length) return null;
  const last = months[months.length - 1], have = new Set(months);
  if(n === 'ytd') n = +last.slice(5, 7);   // January to the last month this source has
  if(fixed && fixed.length) n = fixed.length;
  const cur = fixed && fixed.length ? fixed.slice() : Array.from({length:n}, (_, i) => mAdd(last, i - n + 1)), prev = cur.map(m => mAdd(m, cmp === 'yoy' ? -12 : -n));
  return {cur, prev, n, curOK: cur.every(m => have.has(m)), prevOK: prev.every(m => have.has(m))};
}
const winLabel = ms => ms.length > 1 ? mLab(ms[0]) + ' – ' + mLab(ms[ms.length - 1]) : mLab(ms[0]);
function sumMonthly(rows, months){
  const set = new Set(months); const o = {size:0, y:0, units:0, yu:0, uOK:true, by:new Map()};
  rows.forEach(r => { if(!set.has(r.month)) return; o.size += r.rev; if(isNum(r.units)) o.units += r.units; else o.uOK = false; if(r.y4a){ o.y += r.rev; if(isNum(r.units)) o.yu += r.units; } o.by.set(r.brand, (o.by.get(r.brand) || 0) + r.rev); });
  return o;
}
// Market side of a line from its monthly brand series. rows = the (filtered) monthly rows.
function mktStats(rows, months, n, cmp, fixed){
  const w = windowOf(months, n, cmp, fixed);
  if(!w || !w.curOK) return {w, ok:false};
  const a = sumMonthly(rows, w.cur), b = w.prevOK ? sumMonthly(rows, w.prev) : null;
  const share = a.size ? a.y / a.size : NaN, shareP = b && b.size ? b.y / b.size : NaN;
  const rank = [...a.by].sort((x, y) => y[1] - x[1]).map(x => x[0]);
  return {w, ok:true, size:a.size, prevSize: b ? b.size : NaN, growth: b && b.size ? a.size / b.size - 1 : NaN, yRev:a.y, yPrev: b ? b.y : NaN,
    share, shareD: isNum(share) && isNum(shareP) ? share - shareP : NaN, yGrowth: b && b.y ? a.y / b.y - 1 : NaN,
    units: a.uOK ? a.units : NaN, pidx: a.uOK && a.units && a.yu ? (a.y / a.yu) / (a.size / a.units) * 100 : NaN,
    rank: rank.indexOf('Yes4All') + 1, brands: rank.length, by:a.by, byPrev: b ? b.by : null};
}
// Yes4All side from internal sales (existing CM3 estimate of v2.js: withCm3 + derive), same months.
function intStats(skus, months){
  const h = H(), a = h.emptyAgg(); if(!D.int) return null;
  skus.forEach(r => { const by = D.int.get(r.sku); if(!by) return; months.forEach(m => { const row = by.get(m); if(row) h.addInto(a, h.withCm3(r.sku, row)); }); });
  return h.derive(a);
}
const intOK = months => !!D.int && months.length && months[0] >= D.intFirst && months[months.length - 1] <= D.intLast;
const quadOf = s => !isNum(s.shareD) || !isNum(s.cm3D) ? null : s.shareD >= 0 ? (s.cm3D >= 0 ? 'scale' : s.cm3$D >= 0 ? 'trade' : 'buy') : (s.cm3D >= 0 ? 'invest' : 'fix');
// One scorecard row. Lines with a monthly series use the months of their own market data for both sides;
// the others use the last complete months of internal sales.
function lineStats(l, rows, skus){
  const n = periodN('managerial'), cmp = S.cmp; rows = rows || l.monthly; skus = skus || y4Skus(l);
  const s = {l, key:l.key, name:l.name, pl:l.name, skus:skus.length, unitOnly:!!l.unitOnly};
  let w = null;
  if(l.months.length){ const m = mktStats(rows, l.months, n, cmp, fixedM('managerial')); Object.assign(s, m); w = m.w; s.series = m.ok; }
  else if(l.vr.length){ // one period only: size + share, no growth
    const rev = l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand));
    s.snap = true; s.size = sum(rev, r => +r.value || 0); s.yRev = sum(rev.filter(r => isY4A(r.brand)), r => +r.value || 0); s.share = s.size ? s.yRev / s.size : NaN;
  }
  if(!w || !w.curOK){ if(D.intLast){ const ms = []; for(let m = D.intFirst; m <= D.intLast; m = mAdd(m, 1)) ms.push(m); w = windowOf(ms, n, cmp, fixedM('managerial')); s.intWin = true; } }
  s.w = s.w || w; s.iw = w;
  if(w && D.int && skus.length && intOK(w.cur)){
    const a = intStats(skus, w.cur), b = w.prevOK && intOK(w.prev) ? intStats(skus, w.prev) : null;
    s.gmv = a.gmv; s.cm3$ = a.cm3; s.cm3G = a.cm3_gmv; s.cm3 = a.cm3_gmv > 0 ? a.cm3Pct : NaN; s.cm3Cov = a.gmv ? a.cm3_gmv / a.gmv : NaN;
    if(b){ s.gmvG = b.gmv ? a.gmv / b.gmv - 1 : NaN; s.cm3P = b.cm3_gmv > 0 ? b.cm3Pct : NaN; s.cm3D = isNum(s.cm3) && isNum(s.cm3P) ? s.cm3 - s.cm3P : NaN; s.cm3$D = isNum(s.cm3) && isNum(s.cm3P) ? a.cm3 - b.cm3 : NaN; s.cm3$P = b.cm3; s.cm3GP = b.cm3_gmv; }
  }
  if(l.unitOnly) s.pidx = NaN;
  s.gap = isNum(s.yGrowth) && isNum(s.growth) ? s.yGrowth - s.growth : NaN;
  s.q = quadOf(s);
  return s;
}

// ---------------------------------------------------------------- ASIN items + specs (dynamic per product line)
const fulOf = v => { const s = String(v || '').trim(); return !s ? '' : /fba|ships from amazon/i.test(s) ? 'FBA' : /fbm|ships from/i.test(s) ? 'FBM' : s.length <= 12 ? s : ''; };
// The ASINs of a line and their specs come from market_asins (the research tables are no longer read). Kept as a
// promise so the callers that wait for it stay as they are.
function ensureItems(l){
  if(!l.items) buildItems(l);
  return Promise.resolve();
}
function buildItems(l){
  const by = new Map();
  const get = asin => { let it = by.get(asin); if(!it) by.set(asin, it = {asin, brand:'', title:'', attrs:{}, wk:null}); return it; };
  l.aw.forEach(r => { const it = get(r.asin); it.brand = brandName(r.brand); if(r.title) it.title = r.title; (it.wk = it.wk || new Map()).set(r.week_start, {p:+r.price, u:+r.units || 0, d:+r.days || 7}); });
  // ASINs of the line in the Market ASIN list (market_asins), then the specs noted for them there
  (D.marketAsins.get(l.name) || new Map()).forEach(r => {
    const it = get(r.asin), p = D.kx.prod.get(r.asin);
    if(r.role === 'Yes4All'){ it.brand = 'Yes4All'; it.skuHint = r.sku || it.skuHint; }
    else if(!it.brand && (r.brand || p?.brand)) it.brand = brandName(r.brand || p.brand);
    if(!it.title && p?.title) it.title = p.title;
    if(!it.parent && p?.parent_asin) it.parent = p.parent_asin;
  });
  // the team's own SKUs of the line always appear, also when the ASIN list does not have them
  l.skus.forEach(r => { if(!r.asin) return; const it = get(r.asin); it.brand = 'Yes4All'; if(!it.title) it.title = r.productName || ''; });
  ((D.kx.attrs && D.kx.attrs.get(l.name)) || new Map()).forEach((r, a) => { const it = by.get(a); if(!it) return;
    Object.entries(r.attrs || {}).forEach(([k, v]) => { if(it.attrs[k] == null && v != null && v !== '') it.attrs[k] = String(v); });
    if(r.ful && !it.ful) it.ful = fulOf(r.ful) || r.ful; });
  const rowByAsin = new Map(ROWS.filter(r => r.asin).map(r => [r.asin, r])), info = s => (s ? H().skuInfo(s) : null);
  by.forEach(it => {
    it.keepa = D.keepa.get(it.asin) || null;
    const row = rowByAsin.get(it.asin) || info(it.keepa && it.keepa.sku) || info(it.skuHint);
    if(row){ it.row = row; it.sku = row.sku; it.brand = 'Yes4All'; }
    else if(it.keepa && it.keepa.sku){ it.sku = it.keepa.sku; it.brand = 'Yes4All'; }   // a Yes4All ASIN of another team
    else if(it.skuHint) it.sku = it.skuHint;
    if(!it.brand) it.brand = 'Chưa rõ brand';
    it.y4a = it.brand === 'Yes4All';
    it.rating = it.keepa && isNum(+it.keepa.rating) && it.keepa.rating != null ? +it.keepa.rating : undefined;
  });
  l.items = [...by.values()]; l.schema0 = null;
}
function defaultSchema(l){
  const keys = new Map();
  (l.items || []).forEach(it => Object.entries(it.attrs).forEach(([k, v]) => { if(!keys.has(k)) keys.set(k, new Set()); keys.get(k).add(v); }));
  return {specs:[...keys].map(([key, vals]) => ({key, src:key, type:'single', values:[...vals].sort(natCmp), note:''})), main:'', sub:''};
}
function schemaOf(l){
  const line = D.marketLines.get(l.name), s = dbLine(l) ? line.spec_schema : SCHEMA[l.key] || line?.spec_schema;
  if(s && Array.isArray(s.specs)) return s;
  if(!l.schema0) l.schema0 = {...defaultSchema(l), sub:line?.main_sub_category || ''};
  return l.schema0;
}
// Manual values take precedence over source attributes. A manual null clears the displayed value. An ASIN of the Market
// list reads Supabase only (specRow); the browser copy is for the rest.
function rawSpec(l, it, s){
  const row = specRow(l, it.asin), local = row ? null : OVR[l.key]?.[it.asin], shared = row ? row.specs : D.marketAsins.get(l.name)?.get(it.asin)?.specs;
  if(local && Object.hasOwn(local, s.key)) return local[s.key];
  if(shared && Object.hasOwn(shared, s.key)) return shared[s.key];
  return it.attrs[s.src || s.key];
}
function saveMap(){ try { localStorage.setItem(LS.map, JSON.stringify(OVR)); } catch(e){} }
function saveSchemaLS(){ try { localStorage.setItem(LS.schema, JSON.stringify(SCHEMA)); } catch(e){} }
// Classify ASINs is saved in Supabase (supabase_market_specs.sql) for a line of the Market ASIN list: its spec
// configuration in market_lines.spec_schema, the specs set by hand in market_asins.specs, shared by the team, read from
// Supabase only. The browser keeps a copy (SCHEMA / OVR) only for what Supabase has no row for: the lines not in that list,
// the ASINs not in it, the local files (localhost).
const dbLine = l => !!(MARKET_REMOTE && l && l.cat && D.marketLines && D.marketLines.has(l.cat));
const specRow = (l, asin) => (dbLine(l) && D.marketAsins.get(l.cat)?.get(asin)) || null;
const canClassify = l => !dbLine(l) || canEditMarket();
// what was set by hand on an ASIN; null = nothing
function manualOf(l, asin){
  const r = specRow(l, asin), m = r ? r.specs || {} : OVR[l.key]?.[asin] || {};
  return Object.keys(m).length ? m : null;
}
const sortedJson = o => JSON.stringify(Object.keys(o || {}).sort().map(k => [k, o[k]]));
// changes: [{it, set:{spec: value}, unset:[spec]} | {it, clear:true}] (value null = cleared on purpose). An ASIN of a shared
// line goes to market_patch_specs, one call per distinct change: the new value shows at once, an answer counts only for the
// specs no later call has changed (row.ver = spec -> number of the last call on it), a call that fails puts its specs back.
const SPEC_SAVE = {n: 0, err: '', line: '', seq: 0};
function putSpecs(l, changes){
  const groups = new Map();
  changes.forEach(c => {
    const asin = c.it.asin, row = specRow(l, asin);
    if(!row){
      const own = OVR[l.key] = OVR[l.key] || {};
      if(c.clear) delete own[asin];
      else { const o = own[asin] = own[asin] || {}; Object.assign(o, c.set || {}); (c.unset || []).forEach(k => delete o[k]); if(!Object.keys(o).length) delete own[asin]; }
      if(!Object.keys(own).length) delete OVR[l.key];
      return;
    }
    const prev = {...row.specs || {}}, keys = c.clear ? Object.keys(prev) : [...Object.keys(c.set || {}), ...(c.unset || [])];
    row.specs = c.clear ? {} : Object.assign(Object.fromEntries(Object.entries(prev).filter(([k]) => !(c.unset || []).includes(k))), c.set || {});
    const g = JSON.stringify([c.clear ? 1 : 0, c.set || {}, c.unset || []]);
    if(!groups.has(g)) groups.set(g, {c, items: [], seq: ++SPEC_SAVE.seq});
    const seq = groups.get(g).seq; row.ver = row.ver || {}; keys.forEach(k => { row.ver[k] = seq; });
    groups.get(g).items.push({asin, row, prev, keys});
  });
  saveMap();
  groups.forEach(({c, items, seq}) => sendSpecs(l, c, items, seq));
}
async function sendSpecs(l, c, items, seq){
  SPEC_SAVE.n++; SPEC_SAVE.err = ''; SPEC_SAVE.line = l.key; drawDrSave();
  let rows = null, err = '';
  try { rows = await marketRpc('market_patch_specs', {p_line: l.cat, p_asins: items.map(x => x.asin), p_set: c.set || {}, p_unset: c.unset || [], p_clear: !!c.clear}); }
  catch(e){ err = e.message || String(e); }
  const by = new Map((rows || []).map(r => [r.asin, r]));
  let changed = false, lost = 0;
  items.forEach(x => {
    const row = x.row, r = by.get(x.asin), mine = k => row.ver && row.ver[k] === seq, before = sortedJson(row.specs);
    if(r){
      // the server's specs, except those a later call has changed (answered or not: its answer, or the value it sent, is newer)
      const later = Object.keys(row.ver || {}).filter(k => row.ver[k] > seq), next = {...r.specs || {}};
      later.forEach(k => { if(Object.hasOwn(row.specs, k)) next[k] = row.specs[k]; else delete next[k]; });
      Object.assign(row, {specs: next, specs_by: r.specs_by, specs_at: r.specs_at});
    } else {
      // not saved (the call failed, or the ASIN left the Market list meanwhile): put back what no later call changed
      if(!err) lost++;
      x.keys.forEach(k => { if(!mine(k)) return; if(Object.hasOwn(x.prev, k)) row.specs[k] = x.prev[k]; else delete row.specs[k]; });
    }
    if(sortedJson(row.specs) !== before) changed = true;
  });
  if(err || lost){
    SPEC_SAVE.err = err ? 'Không lưu được: ' + err : `${lost} ASIN không còn trong danh sách Market, chưa lưu được.`; SPEC_SAVE.line = l.key;
    H().toast(err ? 'Không lưu được spec: ' + err : SPEC_SAVE.err);
  }
  SPEC_SAVE.n--;
  try { if(changed) redrawSpecs(l); drawDrSave(); } catch(e){ console.warn('market: redraw after save', e); }
}
// after a save answer: the drawer's rows when it shows this line, else the line itself (filters, Sales mix, Market mix)
function redrawSpecs(l){
  if(lineBy(S.line) !== l) return;
  if(S.dr.open){ if(S.dr.tab === 'map' && el('mkDrRows')) drawDrRows(l); }
  else if(root.V2.activeTab === 'mk') refreshLine();
}
function specDims(l){
  return schemaOf(l).specs.map(s => ({key:'spec:' + s.key, spec:s, label:s.key, type:s.type, note:s.note, values:() => s.values,
    get: it => { const v = rawSpec(l, it, s); if(s.type === 'multi') return (Array.isArray(v) ? v : v != null ? [v] : []).filter(x => s.values.includes(x)); return v != null && !Array.isArray(v) && s.values.includes(v) ? v : UNM; }}));
}
const brandsOf = l => { const extra = [...new Set((l.items || []).map(it => it.brand))].filter(b => !l.brandRank.includes(b)).sort(); return [...l.brandRank.filter(b => b !== 'Yes4All' || (l.items || []).some(it => it.y4a) || l.monthly.some(r => r.y4a)), ...extra]; };
function mktDims(l){
  const d = [{key:'mkt:Brand', label:'Brand', values:() => brandsOf(l), get: it => it.brand}];
  if((l.items || []).some(it => it.ful)) d.push({key:'mkt:Fulfillment', label:'Fulfillment', values:() => [...new Set(l.items.map(it => it.ful).filter(Boolean))].sort(), get: it => it.ful || UNM});
  return d;
}
const y4Dims = l => [['Channel', 'channel'], ['Portfolio', 'portfolio'], ['Lifecycle', 'lifecycle']].map(([label, f]) => ({key:'y4a:' + label, label, y4a:true,
  values:() => [...new Set(l.skus.map(r => r[f]).filter(v => v && v !== 'N/A'))].sort(), get: it => (it.row ? it.row[f] : undefined)}));
// one group per ASIN, named "brand · ASIN" so the legend reads without a lookup (Yes4All ones stay orange-ish)
const asinDim = l => ({key:'asin', label:'ASIN', values:() => l.items.map(it => it.brand + ' · ' + it.asin), get: it => (it.asin ? it.brand + ' · ' + it.asin : UNM)});
const listingDim = l => ({key:'lst:Listing', label:'Listing (Parent ASIN)', values:() => [...new Set(l.items.filter(it => it.parent).map(it => it.brand + ' · ' + it.parent))].sort((a, b) => (b.startsWith('Yes4All') - a.startsWith('Yes4All')) || a.localeCompare(b)), get: it => (it.parent ? it.brand + ' · ' + it.parent : UNM)});
const dimBy = (l, k) => [...specDims(l), ...mktDims(l), ...y4Dims(l), listingDim(l)].find(d => d.key === k);
const selOf = l => S.sel[l.key] || (S.sel[l.key] = {});
function matches(l, it, skip){
  const sel = selOf(l);
  if(it.row && S.nospt && isSpt(it.row) && !(sel['y4a:Channel'] && sel['y4a:Channel'].size)) return false;
  for(const [k, set] of Object.entries(sel)){
    if(k === skip || !set.size) continue;
    const d = dimBy(l, k); if(!d) continue;
    if(d.y4a && !it.y4a) continue;
    const v = d.get(it);
    if(d.type === 'multi'){ for(const x of set) if(!v.includes(x)) return false; }
    else if(!set.has(v)) return false;
  }
  return true;
}
const visible = l => (l.items || []).filter(it => matches(l, it));
const missingOf = (l, it) => specDims(l).filter(d => { const v = d.get(it); return d.type === 'multi' ? !v.length : v === UNM; });
const selCount = l => sum(Object.values(selOf(l)), s => s.size);
// Monthly brand rows of the line after the local filters. Spec filters need ASIN-level sales (weekly source);
// a source that only has brand totals can only follow the Brand filter.
function filteredMonthly(l){
  if(l.kind === 'asin' && l.items){
    const ok = new Set(l.months), g = new Map();
    visible(l).forEach(it => { if(!it.wk) return; it.wk.forEach((o, w) => { if(!(o.p > 0)) return; wkM(w, o).forEach(([m, f]) => { if(!ok.has(m)) return; const k = m + '|' + it.brand; const e = g.get(k) || {month:m, brand:it.brand, rev:0, units:0, y4a:it.y4a}; e.rev += o.p * o.u * f; e.units += o.u * f; g.set(k, e); }); }); });
    return [...g.values()];
  }
  if(l.src === 'keepa' && l.items){   // Keepa estimate of the visible ASINs, so spec filters apply too
    const g = new Map();
    keepaObs(l, visible(l)).forEach(({it, r}) => { const k = r.month + '|' + it.brand, e = g.get(k) || {month:r.month, brand:it.brand, rev:0, units:0, y4a:it.y4a}; e.rev += r.rev; e.units += r.units; g.set(k, e); });
    return [...g.values()];
  }
  const bs = selOf(l)['mkt:Brand'];
  return bs && bs.size ? l.monthly.filter(r => bs.has(r.brand)) : l.monthly;
}
const specFilterIgnored = l => l.kind !== 'asin' && !(l.src === 'keepa' && l.items) && Object.entries(selOf(l)).some(([k, s]) => s.size && k !== 'mkt:Brand');

// ---------------------------------------------------------------- local filter bar
function ddHTML(l, d, boxed){
  const set = selOf(l)[d.key] || new Set(), base = (l.items || []).filter(it => matches(l, it, d.key) && (!d.y4a || it.y4a));
  const vals = d.values().slice(); if(d.type !== 'multi' && d.key.startsWith('spec:') && base.some(it => d.get(it) === UNM)) vals.push(UNM);
  const cnt = v => base.filter(it => { const x = d.get(it); return d.type === 'multi' ? x.includes(v) : x === v; }).length;
  const hint = [d.note, d.type === 'multi' ? 'Khớp đủ các mục đã chọn' : '', d.y4a ? 'Chỉ lọc ASIN Yes4All' : ''].filter(Boolean).join(' · ');
  const btn = boxed ? `<span class="v">${set.size === 0 ? 'Tất cả' : set.size === 1 ? esc([...set][0]) : set.size + ' mục'}</span><span class="c">▾</span>` : `${esc(d.label)}${set.size ? `<span class="n">${set.size}</span>` : ''} ▾`;
  const dd = `<div class="mk-dd${set.size ? ' on' : ''}${S.openDD === d.key ? ' open' : ''}"><button type="button" data-dd="${esc(d.key)}" aria-expanded="${S.openDD === d.key}"${boxed ? ` aria-label="${esc(d.label)}"` : ''}>${btn}</button>
    <div class="mk-menu">${hint ? `<div class="hint">${esc(hint)}</div>` : ''}${vals.map(v => { const n = cnt(v); return `<label class="${n ? '' : 'zero'}"><input type="checkbox" data-k="${esc(d.key)}" data-val="${esc(v)}"${set.has(v) ? ' checked' : ''}><span>${esc(v)}</span><em>${n}</em></label>`; }).join('') || '<div class="hint" style="border:0;margin:0">Chưa có giá trị</div>'}
    ${set.size ? `<button type="button" class="btn small clr" data-clear="${esc(d.key)}">Bỏ chọn</button>` : ''}</div></div>`;
  return boxed ? `<div class="mk-fi"><small title="${esc(hint)}">${esc(d.label)}${d.y4a ? ' · Y4A' : ''}</small>${dd}</div>` : dd;
}
function drawLocal(host, l, c){
  if(!host) return;
  if(c) return drawFilterPanel(host, l, c);
  const specs = specDims(l), items = l.items || [], vis = visible(l), miss = items.filter(it => missingOf(l, it).length).length;
  const tags = Object.entries(selOf(l)).flatMap(([k, s]) => [...s].map(v => `<button type="button" class="mk-tagx" data-untag="${esc(JSON.stringify([k, v]))}" title="Bỏ lọc">${esc(k.slice(k.indexOf(':') + 1))}: <b>${esc(v)}</b><span>✕</span></button>`));
  host.innerHTML = `<div class="mk-local">
    <div class="cap"><b>Lọc trong ${esc(l.name)}</b></div>
    <div class="mk-fg"><span>Specs</span>${specs.map(d => ddHTML(l, d)).join('') || '<span class="v2-note" style="text-transform:none;font-weight:400;letter-spacing:0">Chưa có spec</span>'}
      <button type="button" class="mk-link${miss ? ' warn' : ''}" data-act="classify">✎ Classify ASINs${miss ? ` (${miss} chưa đủ)` : ''}</button></div>
    <div class="mk-fg"><span>Market</span>${mktDims(l).map(d => ddHTML(l, d)).join('')}</div>
    ${l.skus.length ? `<div class="mk-fg"><span title="Chỉ áp dụng cho ASIN Yes4All, đối thủ giữ nguyên">Y4A SKU</span>${y4Dims(l).filter(d => d.values().length).map(d => ddHTML(l, d)).join('')}</div>` : ''}
    <span class="result-count" style="margin-left:auto"><b>${vis.length}</b>/${items.length} ASIN</span>
    ${tags.length || specFilterIgnored(l) ? `<div class="mk-tags">${tags.join('')}${tags.length ? '<button type="button" class="mk-link" data-act="clearsel">Bỏ hết lọc</button>' : ''}${specFilterIgnored(l) ? `<span class="v2-note" style="margin-left:auto">Nguồn chỉ có số bán theo brand${info('Lọc Specs / Y4A SKU chỉ áp dụng cho bảng ASIN và price-drop alerts. Chart và KPI thị trường chỉ theo lọc Brand.')}</span>` : ''}</div>` : ''}
  </div>`;
}

// Daily: the same filters as one panel right above the charts, in groups (period, specs, market, Y4A SKU).
// Period mirrors "Kỳ" of the scope bar; the other groups are the local filters of the line.
function drawFilterPanel(host, l, c){
  const specs = specDims(l), items = l.items || [], vis = visible(l), miss = items.filter(it => missingOf(l, it).length).length;
  const tags = Object.entries(selOf(l)).flatMap(([k, s]) => [...s].map(v => `<button type="button" class="mk-tagx" data-untag="${esc(JSON.stringify([k, v]))}" title="Bỏ lọc">${esc(k.slice(k.indexOf(':') + 1))}: <b>${esc(v)}</b><span>✕</span></button>`));
  const grp = (t, body, extra, tip) => `<div class="mk-fgrp"><div class="gt"${tip ? ` title="${esc(tip)}"` : ''}>${t}${extra || ''}</div><div class="gc">${body}</div></div>`;
  const y4 = l.skus.length ? y4Dims(l).filter(d => d.values().length) : [];
  const source = stackDims(l).find(d => d.key === S.bar.stack);
  const canGroup = c.grain || source?.vm;
  const chosen = chartGrainAvailable(l, source, S.bar.grain) ? S.bar.grain : 'auto';
  const grainOptions = Object.entries(CHART_GRAINS).map(([key, label]) =>
    `<option value="${key}"${key === chosen ? ' selected' : ''}${chartGrainAvailable(l, source, key) ? '' : ' disabled'}>${label}</option>`).join('');
  host.innerHTML = `<section class="card mk-fpanel" aria-label="Bộ lọc của ${esc(l.name)}">
    <div class="ftop"><h3>Bộ lọc · ${esc(l.name)}</h3>
      <div class="pr"><span class="lb">Kỳ</span>${periodBtn('daily', 'mkPeriodF')}${c.label ? `<span class="hint"><b style="color:var(--navy)">${esc(c.label)}</b></span>` : c.grain ? '<span class="hint mk-warn">Kỳ này không có dữ liệu</span>' : ''}</div>
      ${canGroup ? `<div class="mk-ctl" title="Ngày và tuần cần nguồn số bán theo tuần"><label for="mkBarGrain">Theo</label><select id="mkBarGrain">${grainOptions}</select>${chosen === 'day' ? info(DAILY_ESTIMATE, 'Cách tính ước tính theo ngày') : ''}</div>` : ''}
      ${c.grain ? `<div class="mk-ctl"><label for="mkCmpF">So với</label><select id="mkCmpF"><option value="prev"${S.cmp === 'prev' ? ' selected' : ''}>Kỳ liền trước</option><option value="yoy"${S.cmp === 'yoy' ? ' selected' : ''}>Cùng kỳ năm trước</option></select><span class="hint" style="margin:0;font-size:11.5px">${c.prevOK ? esc(c.prevLabel) : 'chưa đủ dữ liệu kỳ so sánh'}</span></div>` : ''}
      ${!c.grain && !l.vr.length ? '' : `<div class="mk-ctl" style="margin-left:auto"><label for="mkBarStack">Stack theo</label><select id="mkBarStack"></select><span id="mkBarMetricW"></span><span id="mkBarViewW"></span><label class="mk-chk" style="padding:0"><input type="checkbox" id="mkBarAsp"${S.bar.asp ? ' checked' : ''}> Đường ASP</label></div>`}</div>
    <div class="mk-fgrid">
      ${grp('Specs', specs.map(d => ddHTML(l, d, true)).join('') || '<span class="hint" style="margin:0">Chưa có spec</span>',
        `<button type="button" class="mk-link${miss ? ' warn' : ''}" data-act="classify">✎ Classify ASINs${miss ? ` (${miss} chưa đủ)` : ''}</button>`)}
      ${grp('Market', mktDims(l).concat(y4).map(d => ddHTML(l, d, true)).join(''))}
    </div>
    <div class="mk-ffoot"><span><b>${vis.length}</b> / ${items.length} ASIN khớp bộ lọc${info('Bộ lọc áp dụng cho KPI, Sales mix, ASP / BSR, bảng ASIN và price-drop alerts của line này.', 'Phạm vi bộ lọc')}</span>${tags.length ? `<div class="mk-tags">${tags.join('')}</div><button type="button" class="btn small" data-act="clearsel">Bỏ hết lọc</button>` : '<span>· chưa lọc</span>'}${exportBtn(c)}
      ${specFilterIgnored(l) ? `<span class="v2-note" style="flex-basis:100%">Nguồn chỉ có số bán theo brand${info('Lọc Specs / Y4A SKU chỉ áp dụng cho bảng ASIN và price-drop alerts. Chart và KPI thị trường chỉ theo lọc Brand.')}</span>` : ''}</div>
  </section>`;
}

// ---------------------------------------------------------------- weekly export (Excel): price, units, GMV per ASIN × week
// Whole weeks of the period on screen. A period counted in months takes the weeks with at least 4 of their 7 days in it.
const exportWeeks = c => (c.l.kind !== 'asin' || !c.range ? [] : c.grain === 'week' ? c.cur
  : c.l.weeks.filter(w => w >= addDaysIso(c.range.from, -3) && w <= addDaysIso(c.range.to, -3)));
const EXPORT_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/></svg>';
let exporting = false;
function exportBtn(c){
  const off = c.l.kind !== 'asin' ? 'Line này chưa có số bán theo tuần' : !exportWeeks(c).length ? 'Kỳ này không có tuần nào có dữ liệu' : !c.vis.length ? 'Không có ASIN nào khớp bộ lọc' : '';
  return `<button type="button" class="btn small mk-exp" id="mkExport" data-act="export-weekly"${off || exporting ? ' disabled' : ''}${exporting ? ' aria-busy="true"' : ''} title="${off || 'Tải Excel: giá, units, GMV từng ASIN theo tuần, đúng kỳ và bộ lọc đang chọn'}">${EXPORT_ICON}<span>${exporting ? 'Đang xuất…' : 'Export theo tuần'}</span></button>`;
}
// One row per ASIN × week with a Helium 10 sale or a Keepa price; what a source does not have stays empty, not 0.
function weeklyTable(l, items, weeks){
  const dims = specDims(l), rows = [];
  const head = ['Tuần từ', 'Tuần đến', 'Product line', 'Brand', 'ASIN', 'SKU', 'Title', ...dims.map(d => d.label), 'Giá bán TB (ASP)', 'Giá Keepa', 'Units', 'GMV ($)'];
  const r2 = v => Math.round(v * 100) / 100;
  items.forEach(it => {
    const kpD = D.kp.get(it.asin), specs = dims.map(d => { const v = d.get(it); return Array.isArray(v) ? v.join(', ') : v === UNM ? '' : v; });
    weeks.forEach(w => {
      const o = it.wk && it.wk.get(w), sold = o && o.p > 0, kpr = kpD ? median(Array.from({length:7}, (_, i) => kpD.get(addDaysIso(w, i)))) : NaN;
      if(!sold && !isNum(kpr)) return;
      rows.push([w, addDaysIso(w, 6), l.name, it.brand, it.asin, it.sku || '', it.title || '', ...specs, sold ? r2(o.p) : null, isNum(kpr) ? r2(kpr) : null, sold ? o.u : null, sold ? r2(o.p * o.u) : null]);
    });
  });
  rows.sort((a, b) => natCmp(a[0], b[0]) || (b[3] === 'Yes4All') - (a[3] === 'Yes4All') || (b[b.length - 1] || 0) - (a[a.length - 1] || 0));
  return {head, rows};
}
async function exportWeekly(){
  const l = lineBy(S.line); if(!l || !l.items || exporting) return;
  // what is on screen at the click: the filters may change while Keepa prices load
  const c = dailyCtx(l), items = shownItems(l, c), weeks = exportWeeks(c), last = weeks[weeks.length - 1];
  if(!items.length || !weeks.length){ H().toast('Không có ASIN hoặc tuần nào để xuất. Đổi kỳ hoặc bỏ bớt lọc.'); return; }
  const filters = Object.entries(selOf(l)).filter(([, s]) => s.size).map(([k, s]) => [k.slice(k.indexOf(':') + 1), [...s].join(', ')]);
  const hidden = l._barOff ? [...l._barOff.names].join(', ') : '', period = periodL('daily'), nospt = S.nospt;
  const show = () => { const b = el('mkExport'); if(b){ const had = document.activeElement === b; b.outerHTML = exportBtn(dailyCtx(lineBy(S.line) || l)); if(had) el('mkExport').focus({preventScroll:true}); } };
  exporting = true; show();
  try {
    const asins = items.map(it => it.asin);
    await Promise.all([root.ttXLSX(), loadKeepaDaily(asins, weeks[0])]);
    const noKp = D.kx.ok ? asins.filter(a => D.kx.prod.has(a) && !kxCovers(a, weeks[0])).length : asins.length;
    const {head, rows} = weeklyTable(l, items, weeks);
    if(!rows.length){ H().toast('Các ASIN đang lọc không có số bán hay giá trong kỳ này.'); return; }
    const X = root.XLSX, ws = X.utils.aoa_to_sheet([head, ...rows]), n = head.length;
    for(let r = 1; r <= rows.length; r++) [[n - 4, '#,##0.00'], [n - 3, '#,##0.00'], [n - 2, '#,##0'], [n - 1, '#,##0.00']].forEach(([k, z]) => { const cell = ws[X.utils.encode_cell({r, c:k})]; if(cell) cell.z = z; });
    ws['!cols'] = head.map((h, i) => ({wch: i === 6 ? 50 : i === 2 ? 22 : Math.max(h.length + 2, 12)}));
    ws['!autofilter'] = {ref: ws['!ref']};
    const about = [['Product line', l.name], ['Kỳ đang chọn', period], ['Tuần xuất', `${dmy(weeks[0])} – ${dmy(addDaysIso(last, 6))} (${weeks.length} tuần đủ 7 ngày)`], ['Số ASIN đang lọc', items.length],
      ...(filters.length ? filters.map(([k, v]) => ['Lọc ' + k, v]) : [['Bộ lọc', 'Không lọc']]), ...(hidden ? [['Nhóm đang ẩn trên chart (không xuất)', hidden]] : []), ['Exclude SPT', nospt ? 'Có' : 'Không'], [],
      ['Units, GMV', 'Ước tính của Helium 10 cho mọi ASIN, kể cả Yes4All; không phải sales nội bộ. Ô trống = Helium 10 không có số của tuần đó, hoặc số trùng variation family đã tính ở ASIN khác.'],
      ['Giá bán TB (ASP)', 'GMV ÷ units của tuần (Helium 10).'],
      ['Giá Keepa', 'Giá niêm yết: trung vị trong tuần của giá New thấp nhất mỗi ngày (thiếu thì lấy Buy Box).' + (noKp ? ` Chưa tải được cho ${noKp} ASIN.` : '')],
      ...(c.grain === 'month' ? [['Lưu ý', 'Kỳ này trên dashboard tính theo tháng; file lấy các tuần có ít nhất 4 ngày trong kỳ nên tổng có thể lệch nhẹ so với KPI.']] : [])];
    const wi = X.utils.aoa_to_sheet(about); wi['!cols'] = [{wch:36}, {wch:110}];
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Theo tuần'); X.utils.book_append_sheet(wb, wi, 'Thông tin');
    X.writeFile(wb, `Yes4All_Market_${l.name.replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '')}_${weeks[0]}_${addDaysIso(last, 6)}.xlsx`);
    H().toast(`Đã xuất ${items.length} ASIN × ${weeks.length} tuần` + (noKp ? ` · thiếu giá Keepa của ${noKp} ASIN` : ''));
  } catch(e){ console.warn('Market: export', e); H().toast('Không xuất được file: ' + (e.message || e)); }
  finally { exporting = false; show(); }
}

// ---------------------------------------------------------------- Daily / PIC view
function buildDaily(){
  el('mkDaily').innerHTML = `
    <section class="card mk-hero" id="mkDHero" aria-live="polite">
      <div class="mk-path" id="mkDPath"></div>
      <h2 class="mk-verdict" id="mkDVerdict"></h2>
      <p class="mk-lede" id="mkDLede"></p>
      <div id="mkDShare"></div>
      <div class="mk-ribbon" id="mkDKpis"></div>
    </section>
    <div class="mk-ch"><h2 id="mkActTitle">Việc cần chú ý</h2></div>
    <div class="mk-acts" id="mkActions" style="margin-bottom:14px"></div>
    <div class="mk-ch"><h2>Thị trường vận động thế nào</h2></div>
    <div id="mkNoMkt" hidden></div>
    <div id="mkLocalD"></div>
    <div class="card" id="mkMixCard">
      <div id="mkMixBody">
        <div class="mk-head"><div class="mk-tt"><h3 id="mkBarTitle">Sales mix</h3><span class="mk-ib" id="mkBarSub"></span></div></div>
        <div class="mk-strip" id="mkBarStrip"></div>
        <div class="mk-legend" id="mkBarLegend"></div>
        <div id="mkBar" class="plot" style="min-height:360px"></div>
        <div class="mk-sub"><div class="mk-tt"><h4 id="mkSubTitle">ASP theo nhóm</h4><span class="mk-ib" id="mkSubHint"></span></div><span id="mkSubMW"></span></div>
        <div id="mkSub" class="plot" style="min-height:230px"></div>
      </div>
      <div class="mk-sub" id="mkTblHead"><h4 id="mkTblLabel" tabindex="-1">ASIN matching the filter</h4></div>
      <div class="tablewrap mk-tbl" style="margin-top:8px"><table id="mkTbl"><thead></thead><tbody></tbody></table></div>
    </div>
    <div class="mk-ch"><h2>Deals alert</h2></div>
    <div class="card">
      <div class="mk-head"><div class="mk-tt"><h3 id="mkDealTitle">Competitor price-drop alerts</h3><span class="mk-ib" id="mkDealHint"></span></div>
        <div class="mk-ctl"><label for="mkDealF">Status</label><select id="mkDealF"><option value="active">Đang giảm</option><option value="new">Mới giảm</option><option value="ended">Đã về giá cũ</option><option value="all">Tất cả</option></select>
          <label for="mkDealS">Sort</label><select id="mkDealS"><option value="disc">Mức giảm</option><option value="upd">Keepa mới cập nhật</option><option value="ams">AMS cao nhất</option><option value="column" disabled hidden>Theo cột</option></select><span id="mkDealHidden"></span><span id="mkDealAdd"></span></div></div>
      <div class="mk-strip" id="mkDealStrip"></div>
      <div class="tablewrap" style="max-height:330px"><table id="mkDeals"><thead></thead><tbody></tbody></table></div>
      <div class="mk-upd" id="mkDealUpd"></div>
    </div>`;
}
// What the Daily blocks read: the visible ASINs, the buckets of the period and one observation per entity × bucket.
function dailyCtx(l){
  const n = periodN('daily'), c = {l, n, vis: visible(l), grain:null, cur:[], prev:[], prevOK:false, obs:[], hasUnits:false}, cu = isCustom('daily'), R = S.range.daily, fx = fixedM('daily');
  if(l.kind === 'asin'){
    // weeks up to about 3 months (a custom range: up to 100 days), months beyond
    c.grain = (cu ? daysIn(R.from, R.to) <= 100 : n <= 3) ? 'week' : 'month'; c.hasUnits = true;
    if(c.grain === 'week'){
      const k = Math.round(n * 4.345), have = new Set(l.weeks);
      // custom: the weeks with at least 4 of their 7 days inside the range
      c.cur = cu ? l.weeks.filter(w => w >= addDaysIso(R.from, -3) && w <= addDaysIso(R.to, -3)) : l.weeks.slice(-k);
      const kc = c.cur.length;
      c.prev = S.cmp === 'yoy' ? c.cur.map(w => addDaysIso(w, -364)) : cu ? c.cur.map(w => addDaysIso(w, -7 * kc)) : l.weeks.slice(-2 * k, -k);
      c.prevOK = !!kc && c.prev.length === kc && c.prev.every(w => have.has(w));
      // not enough whole weeks before (e.g. a Helium 10 export of 6 months): compare complete months when the source has them
      if(!c.prevOK){ const w = windowOf(l.months, n, S.cmp, fx); if(w && w.curOK && w.prevOK) c.grain = 'month'; }
    }
    if(c.grain === 'month'){ const w = windowOf(l.months, n, S.cmp, fx) || {cur:[], prev:[], prevOK:false}, have = new Set(l.months); c.cur = w.cur.filter(m => have.has(m)); c.prev = w.prev; c.prevOK = w.prevOK; }
    const okM = new Set(l.months);
    c.vis.forEach(it => { if(!it.wk) return; it.wk.forEach((o, wk) => { if(!(o.p > 0)) return;
      if(c.grain === 'week') return c.obs.push({ent:it, brand:it.brand, y4a:it.y4a, key:wk, u:o.u, rev:o.p * o.u});
      wkM(wk, o).forEach(([m, f]) => { if(okM.has(m)) c.obs.push({ent:it, brand:it.brand, y4a:it.y4a, key:m, u:o.u * f, rev:o.p * o.u * f}); }); }); });
  } else if(l.months.length){
    c.grain = 'month'; c.hasUnits = !!l.hasUnits;
    const w = windowOf(l.months, n, S.cmp, fx), have = new Set(l.months); c.cur = w.cur.filter(m => have.has(m)); c.prev = w.prev; c.prevOK = w.prevOK;
    if(l.src === 'keepa' && l.items) keepaObs(l, c.vis).forEach(({it, r}) => c.obs.push({ent:it, brand:it.brand, y4a:it.y4a, key:r.month, u:r.units, rev:r.rev}));   // per ASIN: stacks by spec
    else filteredMonthly(l).forEach(r => c.obs.push({ent:{brand:r.brand}, brand:r.brand, y4a:r.y4a, key:r.month, u:r.units, rev:r.rev}));
  }
  const agg = keys => { const set = new Set(keys), o = {u:0, rev:0, yu:0, yrev:0}; c.obs.forEach(x => { if(!set.has(x.key)) return; o.rev += x.rev; if(isNum(x.u)) o.u += x.u; if(x.y4a){ o.yrev += x.rev; if(isNum(x.u)) o.yu += x.u; } }); return o; };
  c.a = agg(c.cur); c.b = c.prevOK ? agg(c.prev) : null;
  c.label = !c.cur.length ? '' : c.grain === 'week' ? dmy(c.cur[0]).slice(0, 5) + ' – ' + dmy(addDaysIso(c.cur[c.cur.length - 1], 6)) : winLabel(c.cur);
  c.range = !c.cur.length ? null : c.grain === 'week' ? {from:c.cur[0], to:addDaysIso(c.cur[c.cur.length - 1], 6)} : {from:c.cur[0], to:addDaysIso(mAdd(c.cur[c.cur.length - 1], 1), -1)};
  c.prevLabel = !c.prevOK ? '' : c.grain === 'week' ? dmy(c.prev[0]).slice(0, 5) + ' – ' + dmy(addDaysIso(c.prev[c.prev.length - 1], 6)) : winLabel(c.prev);
  c.deals = D.kx.ok ? dealSignals(c.vis) : [];
  c.signals = D.kx.ok ? c.deals.filter(s => !s.deal.hidden) : priceSignals(c.vis);
  return c;
}
// keepa_deals → deal signals of competitor ASINs: running now, or ended in the last 30 days.
// status: new = started in the last 3 days and still on · active = still on · ended = over
// amazon_deal = the deal Keepa reports on the product page (dealType + badge): shown by its badge, e.g. "Limited time deal"
const DEAL_T = {amazon_deal:'Amazon deal', price_drop:'Giảm giá', lightning_deal:'Lightning deal', coupon:'Coupon'};
const DEAL_SHORT = {LIMITED_TIME_DEAL:'BD', COUNTDOWN_ENDS_IN:'Countdown'};   // short names the team uses, before the badge
const DEAL_KIND = {LIMITED_TIME_DEAL:'Limited time deal', PRIME_DAY:'Prime Day deal', PRIME_DAY_EARLY:'Early Prime Day deal', EARLY_ACCESS_WITH_PRIME:'Early access với Prime',
  PRIME_EXCLUSIVE:'Prime exclusive deal', SELLING_FAST:'Selling fast', PRIME_SELLING_FAST:'Selling fast (Prime)', COUNTDOWN_ENDS_IN:'Deal đếm ngược', APP_ONLY:'Deal chỉ trên app',
  CLEARANCE_NO_RETURNS:'Clearance', SPECIAL_EVENT_SALE:'Special event sale', GENERIC_OFFER_PROMO:'Promo'};
const dealKind = x => x.type === 'coupon' ? 'cpn' : x.type === 'price_drop' ? 'drop' : x.type === 'lightning_deal' ? 'bd'
  : ['LIMITED_TIME_DEAL', 'COUNTDOWN_ENDS_IN'].includes(x.deal_type) ? 'bd' : /PRIME/.test((x.deal_type || '') + ' ' + (x.access_type || '')) ? 'prime' : 'amz';
// the badge as Amazon shows it: Keepa's badge text; a countdown ("Ends in 23:24:53") counted again from its end time
function amazonBadge(x){
  if(!x || x.type !== 'amazon_deal') return '';
  if(x.badge) return x.badge;
  const left = x.ends_utc ? utcMs(x.ends_utc) - Date.now() : NaN;
  if(x.deal_type === 'COUNTDOWN_ENDS_IN' && left > 0){ const s = Math.floor(left / 1000), p = n => String(n).padStart(2, '0'); return `Ends in ${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`; }
  return '';
}
function dealLabel(x){
  if(x.type !== 'amazon_deal') return DEAL_T[x.type] || x.type;
  const t = DEAL_SHORT[x.deal_type] || x.badge || DEAL_KIND[x.deal_type] || String(x.deal_type || 'Amazon deal').replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
  return /PRIME/.test(x.access_type || '') && !/prime/i.test(t) ? t + ' · Prime' : t;
}
function utcMs(s){ return H().utcMs(s); }
function dealSignals(items){
  const by = new Map(items.filter(it => !it.y4a).map(it => [it.asin, it])), now = Date.now();
  // a price drop / lightning deal overlapping an Amazon deal of the same ASIN is that deal: only the Amazon deal is shown
  const amz = D.kx.deals.filter(x => x.type === 'amazon_deal' && by.has(x.asin)).map(x => ({asin:x.asin, t0:utcMs(x.start_utc), t1:x.end_utc ? utcMs(x.end_utc) : now}));
  const absorbed = x => (x.type === 'price_drop' || x.type === 'lightning_deal') && amz.some(a => {
    const t0 = utcMs(x.start_utc), t1 = x.end_utc ? utcMs(x.end_utc) : now;
    return a.asin === x.asin && t0 <= a.t1 && t1 >= a.t0;
  });
  return D.kx.deals.filter(x => by.has(x.asin) && !absorbed(x)).map(x => {
    const t0 = utcMs(x.start_utc), t1 = utcMs(x.end_utc), on = x.end_utc == null || x.end_utc === '';
    if(!isNum(t0) || (!on && !isNum(t1))) return null;
    if(!on && now - t1 > 30 * 864e5) return null;
    const pct = x.coupon && /%$/.test(x.coupon) ? -parseFloat(x.coupon) / 100 : NaN;
    return {it:by.get(x.asin), deal:x, type:x.type, cur:+x.deal_price, ref:+x.ref_price, a30:NaN, d: isNum(x.drop_pct) ? -x.drop_pct / 100 : pct,
      status: on ? (now - t0 < 3 * 864e5 ? 'new' : 'active') : 'ended', upd:x.start_utc, t0, t1, hours:x.hours, coupon:x.coupon, label:dealLabel(x)};
  }).filter(Boolean);
}
// Keepa snapshot → price-drop signals of competitor ASINs (current Buy Box vs the 30 / 90 day averages)
function priceSignals(items){
  return items.filter(it => !it.y4a && it.keepa).map(it => {
    const k = it.keepa, cur = +k.buybox_current, a30 = +k.buybox_30d, a90 = +k.buybox_90d;
    if(!(cur > 0) || k.buybox_current == null) return null;
    const ref = a90 > 0 && k.buybox_90d != null ? a90 : a30 > 0 && k.buybox_30d != null ? a30 : NaN; if(!isNum(ref)) return null;
    const d = cur / ref - 1, d30 = a30 > 0 && k.buybox_30d != null ? cur / a30 - 1 : NaN;
    let status = null;
    if(d <= -DROP) status = isNum(d30) && d30 <= -DROP ? 'new' : 'active';       // below even the 30-day average = the cut is recent
    else if(a30 > 0 && a90 > 0 && a30 / a90 - 1 <= -DROP && cur >= a30 * 1.03) status = 'ended';   // 30-day average was low, price is back up
    return status ? {it, cur, ref, a30: a30 > 0 ? a30 : NaN, d, status, upd:k.keepa_updated_at || ''} : null;
  }).filter(Boolean);
}
const specSummary = (l, it) => specDims(l).map(d => { const v = d.get(it); return Array.isArray(v) ? (v.length ? v.length + ' mục' : UNM) : v; }).filter(v => v !== UNM).slice(0, 3).join(' · ');

function drawDailyKpis(l, c){
  const h = H(), off = (k, why) => tile(k, 'Data unavailable', why, true);
  const act = c.signals.filter(s => s.status !== 'ended'), miss = (l.items || []).filter(it => missingOf(l, it).length).length;
  const t = [];
  if(c.grain){
    const share = c.a.rev ? c.a.yrev / c.a.rev : NaN, shareP = c.b && c.b.rev ? c.b.yrev / c.b.rev : NaN;
    const half = Math.floor(c.cur.length / 2), m = c.hasUnits ? 'u' : 'rev', part = keys => { const set = new Set(keys); return sum(c.obs.filter(x => set.has(x.key)), x => (isNum(x[m]) ? x[m] : 0)); };
    const h1 = half ? part(c.cur.slice(0, half)) : 0, h2 = half ? part(c.cur.slice(c.cur.length - half)) : 0, tr = h1 ? h2 / h1 - 1 : NaN;
    const pidx = c.hasUnits && !l.unitOnly && c.a.u && c.a.yu ? (c.a.yrev / c.a.yu) / (c.a.rev / c.a.u) * 100 : NaN;
    t.push(tile('Market size', fSz(l, c.a.rev), `${c.b ? h.deltaHtml(c.a.rev, c.b.rev) : ''}<span>${c.hasUnits && !l.unitOnly ? fN(c.a.u) + ' units · ' : ''}${esc(c.label)}</span>`));
    t.push(tile('Market share', isNum(share) ? fP(share) : '—', c.b ? `${h.deltaHtml(share, shareP, false, true)}<span>so với ${esc(c.prevLabel)}</span>` : '<span>chưa đủ dữ liệu kỳ so sánh</span>'));
    t.push(isNum(tr) ? tile('Xu hướng trong kỳ', `<span class="${sgn(tr)}">${pc(tr)}</span>`, `<span>nửa sau so với nửa đầu · ${c.hasUnits ? 'units' : 'doanh thu'}</span>`) : off('Xu hướng trong kỳ', 'Kỳ 1 tháng không chia được hai nửa'));
    t.push(isNum(pidx) ? tile('Price index', Math.round(pidx), `<span>ASP Y4A ${f$2(c.a.yrev / c.a.yu)} · thị trường ${f$2(c.a.rev / c.a.u)}</span>`) : off('Price index', l.unitOnly ? 'Nguồn chỉ có units theo brand, không có giá' : c.hasUnits ? 'Không có units Yes4All trong phạm vi lọc' : 'Nguồn không có units theo brand'));
  } else if(l.vr.length){
    const rev = l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)), size = sum(rev, r => +r.value || 0), y = sum(rev.filter(r => isY4A(r.brand)), r => +r.value || 0);
    t.push(tile('Market size', fN(size), `<span>theo file · ${esc(l.snapPeriod || '1 kỳ')}</span>`));
    t.push(tile('Market share', size ? fP(y / size) : '—'));
    t.push(off('Xu hướng trong kỳ', 'Nguồn chỉ có 1 kỳ, chưa có chuỗi thời gian'));
    t.push(off('Price index', 'Nguồn không có units theo brand'));
  } else {
    ['Market size', 'Market share', 'Xu hướng trong kỳ', 'Price index'].forEach(k => t.push(off(k, 'Product line chưa có số liệu thị trường')));
  }
  const actD = act.map(s => s.d).filter(isNum), actA = new Set(act.map(s => s.it.asin)).size;
  t.push(D.kx.ok
    ? tile('Deal đối thủ', actA, act.length ? `<span>${actA} ASIN đang có deal${actD.length ? ` · sâu nhất <b class="mk-y4a">${pc(Math.min(...actD))}</b>` : ''} · ${act.filter(s => s.status === 'new').length} mới</span>` : `<span>${c.vis.some(it => !it.y4a && D.kx.prod.has(it.asin)) ? 'Không ASIN đối thủ nào đang có deal' : 'Chưa có ASIN đối thủ trong Keepa API'}</span>`)
    : tile('Giảm giá đối thủ', act.length, act.length ? `<span>sâu nhất <b class="mk-y4a">${pc(Math.min(...actD))}</b> · ${act.filter(s => s.status === 'new').length} mới</span>` : `<span>${c.vis.some(it => !it.y4a && it.keepa) ? 'Không ASIN nào dưới TB 90 ngày ' + Math.round(DROP * 100) + '%' : 'Chưa có ASIN đối thủ trong Keepa'}</span>`));
  t.push(tile('ASIN theo dõi', `${c.vis.length}<small> / ${(l.items || []).length}</small>`, `<span>${c.vis.filter(it => it.keepa).length} có trong Keepa</span>` + (miss ?`<button type="button" class="mk-link warn" data-act="classify-missing">${miss} ASIN chưa đủ spec</button>` : (specDims(l).length ? '' : '<span>line chưa cấu hình spec</span>'))));
  el('mkDKpis').innerHTML = t.join('');
}

// colours of the values of a stack dimension
const blend = (a, b) => { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)); const A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v * .62 + B[i] * .38).toString(16).padStart(2, '0')).join(''); };
function swatchOf(v){ const parts = String(v).toLowerCase().split(/\s*[\/&+]\s*/).map(x => SWATCH[x.split(' ')[0]]).filter(Boolean); return !parts.length ? '#C3CAD4' : parts.length > 1 ? blend(parts[0], parts[1]) : parts[0]; }
function valueColors(l, d, vals){
  if(d.key === 'mkt:Brand') return v => colorOf(l, v);
  if(d.key === 'lst:Listing'){ const seen = new Map(); return v => { if(v === UNM) return '#E4E7EC'; const b = v.split(' · ')[0], base = colorOf(l, b), i = seen.has(v) ? seen.get(v) : (seen.set(v, [...seen.keys()].filter(k => k.startsWith(b + ' · ')).length), seen.get(v)); return i ? blend(base, i % 2 ? '#ffffff' : '#000000') : base; }; }
  if(/colou?r|màu/i.test(d.label)) return v => (v === UNM ? '#E4E7EC' : swatchOf(v));
  const real = vals.filter(v => v !== UNM), num = real.filter(v => !isNaN(parseFloat(v)));
  if(real.length && num.length >= real.length * .6) return v => { if(v === UNM) return '#E4E7EC'; const j = num.indexOf(v); return j < 0 ? '#9A86C9' : RAMP[Math.round(1 + j * (RAMP.length - 2) / Math.max(1, num.length - 1))]; };
  return v => (v === UNM ? '#E4E7EC' : CAT[vals.indexOf(v) % CAT.length]);
}
function stackDims(l){
  const a = [mktDims(l)[0]];
  if((l.kind === 'asin' || l.src === 'keepa') && l.items){ a.push(asinDim(l)); if(l.items.some(it => it.parent)) a.push(listingDim(l)); specDims(l).filter(d => d.type !== 'multi').forEach(d => a.push(d)); mktDims(l).slice(1).forEach(d => a.push(d)); }
  [...new Set(l.vm.map(r => r.attribute))].forEach(at => a.push({key:'vm:' + at, label: at.charAt(0).toUpperCase() + at.slice(1) + ' · toàn thị trường (research)', vm:at}));
  return a;
}
const OTHER_LG = '__other_brands__';
const LAND_TOP = 5;   // competitor brands with their own colour and chip in the price vs units scatter
const chartGrainAvailable = (l, d, grain) => !['day', 'week'].includes(grain) || (l.kind === 'asin' && !d?.vm);
const weekDay = iso => new Date(iso + 'T00:00:00Z').getUTCDay();
function chartBucket(day, grain, weekStart){
  if(grain === 'day') return day;
  if(grain === 'week') return addDaysIso(day, -((weekDay(day) - weekStart + 7) % 7));
  if(grain === 'year') return day.slice(0, 4) + '-01-01';
  if(grain === 'quarter') return mAdd(day, -((+day.slice(5, 7) - 1) % 3));
  return day.slice(0, 8) + '01';
}
function chartWindow(keys, sourceGrain, grain, weekStart = 0){
  const days = new Map(), bounds = new Map();
  for(const start of keys){
    const count = sourceGrain === 'week' ? 7 : H().daysIn(start);
    for(let i = 0; i < count; i++){
      const day = addDaysIso(start, i), key = grain === sourceGrain ? start : chartBucket(day, grain, weekStart);
      days.set(day, key);
      if(bounds.has(key)) bounds.get(key).to = day;
      else bounds.set(key, {from:day, to:day});
    }
  }
  return {keys:[...bounds.keys()], bounds, days, source:new Set(keys)};
}
// The chart can regroup a selected period without changing its dates or the KPI and ASIN-table totals.
function* chartObservations(c, window, grain){
  if(grain === c.grain || c.l.kind !== 'asin'){
    for(const o of c.obs){
      if(window.source.has(o.key)) yield grain === c.grain ? o : {...o, key:window.days.get(o.key)};
    }
    return;
  }
  // Use the original weekly records. A week that crosses buckets contributes the fraction of days in each.
  const weights = new Map();
  for(const it of c.vis){
    if(!it.wk) continue;
    for(const [start, o] of it.wk){
      if(!(o.p > 0)) continue;
      const count = o.d || 7, id = start + '|' + count;
      if(!weights.has(id)){
        const counts = new Map();
        for(let i = 0; i < count; i++){
          const key = window.days.get(addDaysIso(start, i));
          if(key) counts.set(key, (counts.get(key) || 0) + 1);
        }
        weights.set(id, counts);
      }
      for(const [key, days] of weights.get(id)){
        const u = o.u * days / count;
        yield {ent:it, key, u, rev:o.p * u};
      }
    }
  }
}
function chartBucketLabel(key, grain){
  if(grain === 'day' || grain === 'week') return key.slice(8, 10) + '/' + key.slice(5, 7) + '/' + key.slice(2, 4);
  if(grain === 'year') return key.slice(0, 4);
  if(grain === 'quarter') return 'Q' + Math.ceil(+key.slice(5, 7) / 3) + ' ' + key.slice(0, 4);
  return mLab(key);
}
const chartBucketTip = ({from, to}) => from === to ? dmy(from) : dmy(from) + ' – ' + dmy(to);
function chartXAxis(labels, grain){
  const dense = ['day', 'week'].includes(grain) && labels.length > 14;
  const axis = {type:'category', tickangle:labels.length > 14 ? -45 : 0, automargin:true};
  if(dense){
    const step = Math.ceil((labels.length - 1) / 12);
    axis.tickmode = 'array';
    axis.tickvals = labels.filter((_, i) => i % step === 0 || i === labels.length - 1);
  }
  return H().ax(axis);
}
function drawBar(l, c){
  const h = H(), B = S.bar, dims = stackDims(l), host = el('mkBar');
  if(!dims.some(d => d.key === B.stack)) B.stack = dims[0].key;
  const d = dims.find(x => x.key === B.stack);
  const grain = B.grain !== 'auto' && chartGrainAvailable(l, d, B.grain) ? B.grain : d.vm ? 'month' : c.grain;
  const unitLabel = grain ? CHART_GRAINS[grain].toLowerCase() : '';
  el('mkBarStack').innerHTML = dims.map(x => `<option value="${esc(x.key)}"${x.key === B.stack ? ' selected' : ''}>${esc(x.label)}</option>`).join('');
  let labels = [], tips = [], segs = [], asp = null, unit = '', metricL = '', money = false, sub = '', buckets = null, prevBy = null, prevCount = 0, cmpOn = false;
  const fixedMetric = !!d.vm || !c.grain || !c.hasUnits || !!l.unitOnly, unitSrc = !!l.unitOnly && !d.vm && !!c.grain;
  if(c.grain && !c.cur.length && !d.vm){
    const sp = [l.weeks && l.weeks.length ? l.weeks[0] : l.months[0], l.weeks && l.weeks.length ? addDaysIso(l.weeks[l.weeks.length - 1], 6) : l.months.length ? addDaysIso(mAdd(l.months[l.months.length - 1], 1), -1) : ''];
    h.draw(host, [], h.lay({annotations:[{text:`Không có dữ liệu trong kỳ ${isCustom('daily') ? periodL('daily') : 'này'}` + (sp[0] && sp[1] ? `<br><span style="font-size:11.5px">Số thị trường của line này có từ ${dmy(sp[0])} tới ${dmy(sp[1])}</span>` : ''), showarrow:false, font:{size:13, color:C.muted}}], xaxis:{visible:false}, yaxis:{visible:false}}));
    ['mkBarLegend', 'mkBarStrip', 'mkBarSub', 'mkBarMetricW', 'mkBarViewW'].forEach(id => { el(id).innerHTML = ''; }); el('mkBarTitle').textContent = 'Sales mix';
    drawBarSub(l, c, d, null, [], [], {l:54, r:12}, grain); return;
  }
  if(d.vm){
    const all = l.vm.filter(r => r.attribute === d.vm), mode = all.some(r => r.mode === 'size') ? 'size' : (all[0] || {}).mode, rows = all.filter(r => r.mode === mode);
    const fxD = fixedM('daily'), months = fxD ? [...new Set(rows.map(r => r.month))].sort().filter(m => fxD.includes(m)) : ((a) => (c.n === 'ytd' ? a.filter(m => a.length && m.slice(0, 4) === a[a.length - 1].slice(0, 4)) : a.slice(-c.n)))([...new Set(rows.map(r => r.month))].sort());
    const window = chartWindow(months, 'month', grain);
    labels = window.keys.map(k => chartBucketLabel(k, grain)); tips = [...window.bounds.values()].map(chartBucketTip);
    unit = unitLabel; metricL = 'market size (theo file)';
    const vals = [...new Set(rows.map(r => r.variation))], col = valueColors(l, {key:d.key, label:d.vm}, vals);
    const by = new Map(vals.map(v => [v, new Map()]));
    rows.forEach(r => {
      const key = window.days.get(r.month);
      if(!key) return;
      const series = by.get(r.variation);
      series.set(key, (series.get(key) || 0) + (+r.value || 0));
    });
    segs = vals.map(v => ({name:v, color:col(v), vals:window.keys.map(k => by.get(v).get(k) || 0)}));
    sub = `Market size theo ${d.vm} toàn thị trường, từ chart trong file nghiên cứu. Không tách Yes4All, không theo bộ lọc.`;
  } else if(!c.grain){
    const rev = l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)), bs = selOf(l)['mkt:Brand'];
    if(!rev.length){ h.draw(host, [], h.lay({annotations:[{text:'Data unavailable · product line này chưa có số bán theo brand hay variation', showarrow:false, font:{size:13, color:C.muted}}], xaxis:{visible:false}, yaxis:{visible:false}})); el('mkBarLegend').innerHTML = ''; el('mkBarStrip').innerHTML = ''; el('mkBarSub').innerHTML = ''; el('mkBarMetricW').innerHTML = ''; el('mkBarViewW').innerHTML = ''; el('mkBarTitle').textContent = 'Sales mix'; drawBarSub(l, c, d, null, [], [], {l:54, r:12}, grain); return; }
    labels = [...new Set(rev.map(r => r.variation))]; tips = labels; unit = 'variation'; metricL = 'market size (theo file)';
    const brands = brandsOf(l).filter(b => rev.some(r => brandName(r.brand) === b) && (!bs || !bs.size || bs.has(b)));
    segs = brands.map(b => ({name:b, color:colorOf(l, b), vals: labels.map(v => sum(rev.filter(r => brandName(r.brand) === b && r.variation === v), r => +r.value || 0))}));
    sub = `Nguồn chỉ có 1 kỳ (${l.snapPeriod || 'snapshot'}): market size theo variation.`;
  } else {
    const m = c.hasUnits && (B.metric === 'units' || l.unitOnly) ? 'u' : 'rev'; money = m === 'rev'; metricL = money ? 'Revenue' : 'Units'; unit = unitLabel;
    const weekday = l.weeks.length ? weekDay(l.weeks[0]) : 0;
    buckets = chartWindow(c.cur, c.grain, grain, weekday);
    const idx = new Map(buckets.keys.map((k, i) => [k, i]));
    labels = buckets.keys.map(k => chartBucketLabel(k, grain)); tips = [...buckets.bounds.values()].map(chartBucketTip);
    const by = new Map(), z = () => labels.map(() => 0);
    for(const o of chartObservations(c, buckets, grain)){
      const i = idx.get(o.key), v = d.get(o.ent);
      if(!by.has(v)) by.set(v, {v:z(), u:z(), r:z()});
      const g = by.get(v); g.v[i] += isNum(o[m]) ? o[m] : 0; if(isNum(o.u)) g.u[i] += o.u; g.r[i] += o.rev;
    }
    const order = d.values().filter(v => by.has(v)); [...by.keys()].forEach(v => { if(!order.includes(v)) order.push(v); });
    const col = valueColors(l, d, order);
    segs = order.map(v => ({name:v, color:col(v), vals:by.get(v).v, u:by.get(v).u, r:by.get(v).r}));
    // the same groups over the comparison period, for the cards under the title
    cmpOn = true;
    if(c.prevOK){
      prevBy = new Map();
      prevCount = chartWindow(c.prev, c.grain, grain, weekday).keys.length;
      // Comparison cards use the complete comparison period regardless of the chart grouping.
      const ps = new Set(c.prev);
      c.obs.forEach(o => { if(!ps.has(o.key)) return; const v = d.get(o.ent); prevBy.set(v, (prevBy.get(v) || 0) + (isNum(o[m]) ? o[m] : 0)); });
    }
    if(c.hasUnits && !l.unitOnly && B.asp) asp = true;
    sub = grain === 'day' ? DAILY_ESTIMATE : '';
  }
  // Brand stack: Yes4All + the 5 biggest brands of the window, the rest folded into one group (one chip, one colour)
  const allSegs = segs;
  if(d.key === 'mkt:Brand' || d.key === 'asin'){
    const big = (a, b) => sum(b.vals) - sum(a.vals), ya = segs.filter(s => isY4A(s.name)).sort(big), y = d.key === 'asin' ? ya.slice(0, 5) : ya;
    const top = segs.filter(s => !isY4A(s.name)).sort(big), rest = top.slice(5).concat(ya.slice(y.length)).sort(big);
    if(rest.length > 1){
      const add = f => labels.map((_, i) => sum(rest, s => (s[f] ? s[f][i] : 0)));
      segs = [...y, ...top.slice(0, 5), {name:rest.length + (d.key === 'asin' ? ' ASIN khác' : ' brand khác'), names:rest.map(s => s.name), key:OTHER_LG, color:C.other, vals:add('vals'), u:add('u'), r:add('r'), tip:rest.map(s => s.name).join(', ')}];
    }
  }
  // ASIN stack: colours by rank among the groups shown, Yes4All in shades of orange, competitors in the
  // categorical palette (grey stays for the merged group)
  if(d.key === 'asin'){ const Y = ['#E86A10', '#FF9A4D', '#B84E00', '#F5B57E', '#8A3A00'], P = ['#2a78d6', '#1baf7a', '#eda100', '#7C3AED', '#e87ba4', '#0891b2', '#8FA65B', '#C0392B']; let yi = 0, ci = 0;
    segs.forEach(s => { if(s.key === OTHER_LG) return; s.color = isY4A(s.name) ? Y[yi++ % Y.length] : P[ci++ % P.length]; }); }
  const segKey = s => s.key || s.name, vis = segs.filter(s => !B.hidden.has(segKey(s)));
  // the ASIN table follows the legend too: groups switched off here drop out of it
  const offNames = new Set(segs.filter(s => B.hidden.has(segKey(s))).flatMap(s => s.names || [s.name]));
  l._barOff = !d.vm && offNames.size ? {d, names:offNames} : null;
  let aspU = null;
  if(asp === true){ const U = labels.map((_, i) => sum(vis, s => s.u[i])), R = labels.map((_, i) => sum(vis, s => s.r[i])); asp = U.map((u, i) => (u ? R[i] / u : null)); aspU = U; }
  const share = B.view === 'share', totals = labels.map((_, i) => sum(vis, s => s.vals[i]));
  const decimals = grain === 'day' ? ',.2f' : ',.0f', fmt = money ? '$' + decimals : decimals;
  const data = vis.map(s => ({type:'bar', name:s.name, x:labels, y:s.vals.map((v, i) => (share ? (totals[i] ? v / totals[i] : 0) : v)), marker:{color:s.color, line:{color:'#fff', width:.6}}, texttemplate:'',
    customdata:s.vals.map((v, i) => [tips[i], v, totals[i] ? v / totals[i] : 0]), hovertemplate:`<b>${esc(s.name)}</b>${s.tip ? '<br><span style="font-size:10.5px">' + esc(s.tip.length > 90 ? s.tip.slice(0, 88) + '…' : s.tip) + '</span>' : ''} · %{customdata[0]}<br>%{customdata[1]:${fmt}} (%{customdata[2]:.1%})<extra></extra>`}));
  const shortValue = v => grain === 'day' ? (money ? f$2(v) : v.toLocaleString('en-US', {maximumFractionDigits:2})) : money ? f$(v) : fN(v);
  if(!share && labels.length <= 20) data.push({type:'scatter', mode:'text', x:labels, y:totals, text:totals.map(shortValue), textposition:'top center', textfont:{size:10, color:C.muted}, hoverinfo:'skip', showlegend:false, cliponaxis:false});
  if(asp) data.push({type:'scatter', mode:'lines+markers', name:'ASP', x:labels, y:asp, yaxis:'y2', line:{color:C.ink, width:1.6, dash:'dot'}, marker:{size:4, color:C.ink}, customdata:aspU, texttemplate:'', hovertemplate:`ASP %{y:$.2f} (%{customdata:${decimals}} units)<extra></extra>`});
  h.draw(host, data, h.lay({barmode:'stack', bargap:.28, showlegend:false, hovermode:'closest', margin:{l:54, r: asp ? 46 : 12, t:16, b:34},
    xaxis:chartXAxis(labels, grain), yaxis:h.ax(share ? {tickformat:'.0%', range:[0, 1]} : {tickformat:'~s', tickprefix: money ? '$' : '', rangemode:'tozero'}),
    ...(asp ? {yaxis2: h.ax({overlaying:'y', side:'right', tickprefix:'$', showgrid:false, title:{text:'ASP', font:{size:10.5, color:C.muted}}})} : {})}));
  const grand = sum(segs, s => sum(s.vals));
  el('mkBarLegend').innerHTML = segs.map(s => `<button type="button" class="mk-lg${B.hidden.has(segKey(s)) ? ' off' : ''}" data-lg="${esc(segKey(s))}" style="border-left-color:${s.color}" title="${s.tip ? esc(s.tip) + ' · ' : ''}Bấm để ẩn / hiện">${esc(s.name)}<em>${grand ? (sum(s.vals) / grand * 100).toFixed(1) : 0}%</em></button>`).join('');
  el('mkBarMetricW').innerHTML = seg('mkBarMetric', [['units', 'Units', fixedMetric && !unitSrc, fixedMetric ? 'Nguồn của chart này không có units' : ''], ['rev', 'Revenue', fixedMetric, unitSrc ? 'Nguồn của line này chỉ có units theo brand' : '']], unitSrc ? 'units' : fixedMetric ? null : B.metric);
  el('mkBarViewW').innerHTML = seg('mkBarView', [['size', 'Market size'], ['share', 'Market share']], B.view);
  el('mkBarAsp').disabled = !(c.grain && c.hasUnits && !d.vm && !l.unitOnly); el('mkBarAsp').checked = B.asp;
  setInfo('mkBarSub', sub);
  el('mkBarTitle').textContent = `${d.vm ? 'Market size' : metricL} theo ${d.vm ? d.vm : d.label} · theo ${unit}`;
  drawBarSub(l, c, d, buckets, labels, vis, {l:54, r: asp ? 46 : 12}, grain);
  // supporting metrics of the chart
  const tot = sum(totals), n = labels.length || 1, y = vis.find(s => s.name === 'Yes4All');
  const fV = v => (money ? f$(v) : fN(v)), pv = s => sum(s.names || [s.name], k => prevBy.get(k) || 0), ptot = prevBy ? sum(vis, pv) : NaN;
  const arrow = (x, isPP) => (!isNum(x) ? '' : `<em class="${x > 5e-4 ? 'mk-up' : x < -5e-4 ? 'mk-dn' : 'mk-mut'}">${x > 5e-4 ? '▲' : x < -5e-4 ? '▼' : '■'} ${isPP ? pp(x) : pc(x)}</em>`);
  const g = ptot > 0 ? tot / ptot - 1 : NaN, none = cmpOn && !prevBy ? '<span class="mk-warn">Chưa đủ dữ liệu kỳ so sánh</span>' : '';
  const top = allSegs.length ? allSegs.slice().sort((a, b) => sum(b.vals) - sum(a.vals))[0].name : null, topP = prevBy && prevBy.size ? [...prevBy].sort((a, b) => b[1] - a[1])[0][0] : null;
  const strip = [[`Tổng ${metricL.toLowerCase()}`, fV(tot), unit === 'variation' ? esc(l.snapPeriod) : isCustom('daily') ? 'kỳ tùy chọn' : periodL('daily'), prevBy ? `${arrow(g)}vs ${fV(ptot)}` : none],
    [`TB / ${unit}`, shortValue(tot / n), n + ' ' + unit, prevCount ? `${arrow(ptot > 0 ? (tot / n) / (ptot / prevCount) - 1 : NaN)}vs ${shortValue(ptot / prevCount)}` : '']];
  if(d.key === 'mkt:Brand') strip.push(['Yes4All', y && tot ? fP(sum(y.vals) / tot) : '—', 'trong tổng đang hiện', prevBy && y && tot && ptot ? `${arrow(sum(y.vals) / tot - pv(y) / ptot, true)}vs ${fP(pv(y) / ptot)}` : '']);
  strip.push(['Nhóm lớn nhất', top ? esc(top) : '—', `${allSegs.length} nhóm`, topP ? (topP === top ? 'kỳ trước cũng dẫn đầu' : `kỳ trước: <b>${esc(topP)}</b>`) : '']);
  const cmpTip = prevBy ? ` title="${esc('So với ' + cmpL() + ': ' + c.prevLabel)}"` : '';
  el('mkBarStrip').innerHTML = strip.map(([k, v, s, dl]) => `<div${cmpTip}><small>${k}</small><b>${v}</b><span>${s || ''}</span>${dl ? `<div class="dl">${dl}</div>` : ''}</div>`).join('');
}

// Under the Sales mix: ASP, BSR or Keepa price of each group of the stack, same colours and same buckets as the bars.
//   ASP = revenue ÷ units of the visible ASINs of the group in the bucket; dashed = all visible ASINs.
//   BSR = best (lowest) Keepa BSR among the group's visible ASINs on each day, median of the days of the bucket.
//   Giá Keepa = median of the group's visible ASINs' Keepa price (lowest New, else Buy Box) on each day, median of
//   the days of the bucket; dashed = all visible ASINs. A listed price, where ASP is what Helium 10 says sold.
function drawBarSub(l, c, d, buckets, labels, vis, mg, grain){
  const h = H(), B = S.bar, host = el('mkSub');
  const keys = buckets?.keys;
  const aspOK = !!keys && c.hasUnits && !l.unitOnly;
  const names = s => s.names || [s.name];
  const memOf = s => { const ns = new Set(names(s)); return c.vis.filter(it => it.asin && ns.has(d.get(it))); };
  const rk = it => D.rank.get(it.asin), bsrOK = !!keys && vis.some(s => memOf(s).some(it => rk(it) && rk(it).size));
  const kpOf = it => D.kp.get(it.asin), kpOK = !!keys && vis.some(s => memOf(s).some(it => kpOf(it) && kpOf(it).size));
  // Sub Rank: only ASINs whose own main sub-category is the line's, so every rank is in the same list
  const sub = lineSub(l), srk = it => (subOwn(it.asin, sub) ? D.srank.get(it.asin) : null);
  const srOK = !!keys && !!sub.low && vis.some(s => memOf(s).some(it => srk(it) && srk(it).size));
  const ok = {asp:aspOK, bsr:bsrOK, sr:srOK, kp:kpOK};
  let m = ok[B.sub] ? B.sub : ['asp', 'bsr', 'sr', 'kp'].find(k => ok[k]) || null;
  const why = !keys ? (d.vm ? 'Chart này lấy market size từ file nghiên cứu, không có giá hay BSR theo nhóm' : 'Nguồn của line này chỉ có 1 kỳ, chưa có chuỗi theo thời gian') : '';
  el('mkSubMW').innerHTML = seg('mkSubM', [['asp', 'ASP', !aspOK, aspOK ? '' : why || (l.unitOnly ? 'Nguồn của line này chỉ có units theo brand' : 'Nguồn của line này chưa có units')],
    ['bsr', 'BSR', !bsrOK, bsrOK ? '' : why || (l.ranksLoading ? 'Đang tải lịch sử BSR…' : 'Chưa có lịch sử BSR của ASIN nào trong nhóm')],
    ['sr', 'Sub Rank', !srOK, srOK ? '' : why || (!sub.low ? 'Line chưa có sub-category: chọn trong Cấu hình line' : l.ranksLoading ? 'Đang tải lịch sử Sub Rank…' : `Chưa có lịch sử Sub Rank trong ${sub.name} của ASIN nào trong nhóm`)],
    ['kp', 'Giá Keepa', !kpOK, kpOK ? '' : why || (l.ranksLoading ? 'Đang tải lịch sử giá Keepa…' : 'Chưa có lịch sử giá Keepa của ASIN nào trong nhóm')]], m);
  const unitL = grain ? CHART_GRAINS[grain].toLowerCase() : 'thời gian';
  el('mkSubTitle').textContent = (m === 'bsr' ? 'BSR' : m === 'sr' ? 'Sub Rank' : m === 'kp' ? 'Giá Keepa' : 'ASP') + ' theo ' + (d.vm ? d.vm : d.key === 'asin' ? 'ASIN' : d.label.toLowerCase()) + ' · theo ' + unitL;
  if(!m){
    el('mkSubHint').innerHTML = '';
    try { Plotly.purge(host); } catch(e){}
    host.style.minHeight = ''; host.innerHTML = pending('Data unavailable', esc(why || 'Nguồn của line này chưa có units hay lịch sử BSR theo thời gian'));
    return;
  }
  host.style.minHeight = '230px'; if(host.querySelector('.mk-pending')) host.innerHTML = '';
  let data = [];
  if(m === 'asp'){
    const decimals = grain === 'day' ? ',.2f' : ',.0f';
    vis.forEach(s => data.push({type:'scatter', mode:'lines+markers', name:s.name, x:labels, y:keys.map((_, i) => (s.u && s.u[i] > 0 ? s.r[i] / s.u[i] : null)), connectgaps:false,
      line:{color:s.color, width: isY4A(s.name) ? 2.6 : 1.6}, marker:{size:4, color:s.color}, customdata:keys.map((_, i) => (s.u ? s.u[i] : 0)), texttemplate:'', hovertemplate:`<b style="color:${s.color}">${esc(s.name)}</b> %{y:$.2f} (%{customdata:${decimals}} units)<extra></extra>`}));
    const U = keys.map((_, i) => sum(vis, s => (s.u ? s.u[i] : 0))), R = keys.map((_, i) => sum(vis, s => (s.r ? s.r[i] : 0)));
    data.push({type:'scatter', mode:'lines', name:'Tất cả', x:labels, y:U.map((u, i) => (u > 0 ? R[i] / u : null)), customdata:U, line:{color:C.ink, width:1.6, dash:'dash'}, texttemplate:'', hovertemplate:`<b>Tất cả đang hiện</b> %{y:$.2f} (%{customdata:${decimals}} units)<extra></extra>`});
    setInfo('mkSubHint', 'ASP = doanh thu ÷ units (Helium 10) của các ASIN đang lọc trong mỗi nhóm · nét đứt = tất cả đang hiện');
  } else if(m === 'kp'){
    const idx = new Map(keys.map((k, i) => [k, i]));
    let first = '', last = '';
    // daily median over the ASINs, then the median of the days of each bucket
    const series = members => {
      const byDay = new Map();
      members.forEach(it => { const p = kpOf(it); if(p) p.forEach((v, day) => { if(!byDay.has(day)) byDay.set(day, []); byDay.get(day).push(v); }); });
      const per = keys.map(() => []);
      byDay.forEach((vs, day) => { const i = idx.get(buckets.days.get(day)); if(i == null) return; per[i].push(median(vs)); if(!first || day < first) first = day; if(day > last) last = day; });
      return {y:per.map(a => (a.length ? median(a) : null)), n:per.map(a => a.length)};
    };
    vis.forEach(s => { const r = series(memOf(s)); if(r.y.some(v => v != null)) data.push({type:'scatter', mode:'lines+markers', name:s.name, x:labels, y:r.y, connectgaps:false,
      line:{color:s.color, width: isY4A(s.name) ? 2.6 : 1.6}, marker:{size:4, color:s.color}, customdata:r.n, texttemplate:'', hovertemplate:`<b style="color:${s.color}">${esc(s.name)}</b> %{y:$.2f} (%{customdata} ngày)<extra></extra>`}); });
    const all = series(vis.flatMap(memOf));
    if(data.length) data.push({type:'scatter', mode:'lines', name:'Tất cả', x:labels, y:all.y, line:{color:C.ink, width:1.6, dash:'dash'}, texttemplate:'', hovertemplate:'<b>Tất cả đang hiện</b> %{y:$.2f}<extra></extra>'});
    setInfo('mkSubHint', `Giá Keepa = giá New thấp nhất mỗi ngày (≈ Buy Box, thiếu thì lấy Buy Box), trung vị các ASIN đang lọc trong nhóm rồi trung vị theo ${unitL} · là giá niêm yết, khác ASP · nét đứt = tất cả đang hiện${first ? ' · Keepa ' + dmy(first) + ' – ' + dmy(last) : ''}`);
  } else {
    const idx = new Map(keys.map((k, i) => [k, i])), get = m === 'sr' ? srk : rk;
    let first = '', last = '';
    vis.forEach(s => {
      const best = new Map();
      memOf(s).forEach(it => { const r = get(it); if(r) r.forEach((v, day) => { if(!isNum(v) || v <= 0) return; const b = best.get(day); if(b == null || v < b) best.set(day, v); }); });
      const per = keys.map(() => []);
      best.forEach((v, day) => { const i = idx.get(buckets.days.get(day)); if(i == null) return; per[i].push(v); if(!first || day < first) first = day; if(day > last) last = day; });
      if(per.some(a => a.length)) data.push({type:'scatter', mode:'lines+markers', name:s.name, x:labels, y:per.map(a => (a.length ? median(a) : null)), connectgaps:false,
        line:{color:s.color, width: isY4A(s.name) ? 2.6 : 1.6}, marker:{size:4, color:s.color}, texttemplate:'', hovertemplate:`<b style="color:${s.color}">${esc(s.name)}</b> #%{y:,.0f}<extra></extra>`});
    });
    const shown = vis.flatMap(memOf), inSub = shown.filter(it => subOwn(it.asin, sub)).length;
    setInfo('mkSubHint', m === 'sr'
      ? `Hạng trong sub-category ${sub.name}: hạng tốt nhất trong nhóm mỗi ngày, trung vị theo ${unitL} · chỉ ASIN có sub-category chính là ${sub.name} (${fN(inSub)}/${fN(shown.length)} đang hiện) · trục đảo: lên = tốt hơn · Keepa${first ? ' ' + dmy(first) + ' – ' + dmy(last) : ''}`
      : `BSR tốt nhất trong nhóm mỗi ngày, trung vị theo ${unitL} · trục đảo: lên = tốt hơn · Keepa${first ? ' ' + dmy(first) + ' – ' + dmy(last) : ''}`);
  }
  // BSR within one decade reads better on a linear axis.
  let minRank = Infinity, maxRank = 0;
  const ranked = m === 'bsr' || m === 'sr';
  if(ranked) for(const trace of data) for(const v of trace.y){
    if(!isNum(v) || v <= 0) continue;
    minRank = Math.min(minRank, v); maxRank = Math.max(maxRank, v);
  }
  const wide = maxRank / minRank >= 10;
  h.draw(host, data, h.lay({showlegend:false, hovermode:'x unified', margin:{l:mg.l, r:mg.r, t:8, b:30},
    xaxis:chartXAxis(labels, grain),
    yaxis:h.ax(ranked ? (wide ? {type:'log', autorange:'reversed', dtick:'D2', tickformat:'~s'} : {autorange:'reversed', tickformat:'~s'}) : {tickprefix:'$'}),
    annotations: data.length ? [] : [{text:'Không nhóm nào có số liệu trong kỳ này', showarrow:false, font:{size:13, color:C.muted}}]}));
}

// Price ladder of the research file: one row per variation, a dot per brand at its price (market_variation, 1 period)
function ladderPlot(l, host, focus){
  const h = H(), dim = b => (focus && focus !== b ? .15 : b === 'Yes4All' ? .92 : .7);
  const bs = selOf(l)['mkt:Brand'], on = r => !bs || !bs.size || bs.has(brandName(r.brand));
  const prices = l.vr.filter(r => r.metric === 'price' && on(r)), revs = l.vr.filter(r => r.metric === 'revenue'), vars = [...new Set(prices.map(r => r.variation))].sort(natCmp);
  const nameOf = r => (isPlan(r.brand) ? String(r.brand) : brandName(r.brand)), brands = [...new Set(prices.map(nameOf))], rawOf = b => r => nameOf(r) === b;
  const vTot = new Map(vars.map(v => [v, sum(revs.filter(r => r.variation === v && !isPlan(r.brand)), r => +r.value || 0)]));
  const shOf = (b, v) => (vTot.get(v) ? sum(revs.filter(r => r.variation === v).filter(rawOf(b)), r => +r.value || 0) / vTot.get(v) : 0);
  const data = brands.map(b => { const ps = prices.filter(rawOf(b)), plan = isPlan(b), col = plan ? C.y4a : colorOf(l, b);
    return {type:'scatter', mode:'markers', name:b, y:ps.map(r => r.variation), x:ps.map(r => +r.value), opacity: plan ? 1 : dim(b),
      marker:{size:ps.map(r => (plan ? 11 : 9 + 28 * Math.sqrt(shOf(b, r.variation)))), color: plan ? '#fff' : col, symbol: plan ? 'diamond' : 'circle', line:{width: plan ? 2 : 1.4, color: plan ? C.y4a : '#fff'}},
      customdata:ps.map(r => [shOf(b, r.variation)]), hovertemplate:`<b>${esc(b)}</b> · %{y}<br>Giá %{x:$.2f}${plan ? '<br>Giá dự kiến của sản phẩm mới' : '<br>Share trong variation %{customdata[0]:.0%}'}<extra></extra>`}; });
  h.draw(host, data, h.lay({showlegend:false, hovermode:'closest', margin:{l:10, r:16, t:8, b:40}, xaxis:h.ax({tickprefix:'$', title:{text:'Giá', font:{size:11, color:C.muted}}}), yaxis:h.ax({type:'category', categoryorder:'array', categoryarray:vars, automargin:true, autorange:'reversed'}),
    shapes:vars.map(v => { const ps = prices.filter(r => r.variation === v).map(r => +r.value); return {type:'line', xref:'x', yref:'y', x0:Math.min(...ps), x1:Math.max(...ps), y0:v, y1:v, line:{color:'#E4E7EC', width:6}, layer:'below'}; })}));
  const yv = vars.map(v => { const y = prices.find(r => r.variation === v && isY4A(r.brand)), ps = prices.filter(r => r.variation === v && !isY4A(r.brand) && !isPlan(r.brand)).map(r => +r.value); return y && ps.length ? {v, d: +y.value / median(ps) - 1} : null; }).filter(Boolean);
  return {brands, vars,
    sub:`Mỗi hàng = 1 variation · chấm = giá brand, kích thước = share trong variation (${l.snapPeriod || 'theo file'}) · vạch xám = khoảng giá thị trường${brands.some(isPlan) ? ' · hình thoi = giá dự kiến sản phẩm mới' : ''}`,
    read: yv.length ? `<b>Yes4All so với trung vị đối thủ cùng variation:</b> ${yv.map(x => `${esc(x.v)} <span class="${Math.abs(x.d) < .05 ? 'mk-mut' : x.d > 0 ? 'mk-warn' : 'mk-up'}">${pc(x.d)}</span>`).join(' · ')}` : 'File này chưa có giá Yes4All theo variation để so với đối thủ.'};
}
// ---- ASIN table
const kp = (it, f) => (it.keepa && it.keepa[f] != null && isNum(+it.keepa[f]) ? +it.keepa[f] : NaN);
function unitsIn(it, c){ if(!it.wk || !c.grain) return NaN; let u = 0; if(c.grain === 'week') c.cur.forEach(w => { const o = it.wk.get(w); if(o) u += o.u; }); else { const set = new Set(c.cur); it.wk.forEach((o, w) => wkM(w, o).forEach(([m, f]) => { if(set.has(m)) u += o.u * f; })); } return u; }
const canEditMarket = () => ['pic', 'leader', 'manager'].includes(root.TT_AUTH?.profile?.role);
const canRemoveCompetitor = l => !!(l.cat && D.marketAsinRemovals && canEditMarket() && (!MARKET_REMOTE || D.marketLines.has(l.cat)));
const REMOVE_ASIN_ICON = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg>';
const pendingAsinRemovals = new Set();
async function removeCompetitor(l, button){
  const asin = button.dataset.removeCompetitor;
  const item = l.items?.find(it => it.asin === asin);
  const key = l.cat + '|' + asin;
  if(!item || item.y4a || !canRemoveCompetitor(l) || pendingAsinRemovals.has(key)) return;
  const focused = document.activeElement === button;
  if(!window.confirm(`Xóa ASIN ${asin} khỏi product line “${l.name}” trong Supabase?\n\nASIN ở product line khác và lịch sử giá, số bán vẫn được giữ.`)) return;
  pendingAsinRemovals.add(key);
  button.disabled = true;
  try {
    await marketRpc('market_remove_competitor', {p_line:l.cat, p_asin:asin});
  } catch(e){ H().toast('Không xóa được ASIN: ' + (e.message || e)); return; }
  finally { pendingAsinRemovals.delete(key); button.disabled = false; }
  try {
    rememberRemovedMarketAsin(l.cat, asin);
    D.marketAsins.get(l.cat)?.delete(asin);
    // Helium 10 and research both reach the dashboard through the weekly ASIN list.
    D.aw = D.aw.filter(r => r.category !== l.cat || r.asin !== asin);
    buildLines();
    H().toast(`Đã xóa ASIN ${asin} khỏi ${l.name}.`);
    if(root.V2.activeTab === 'mk'){
      await refresh();
      if(focused && S.line === l.key && S.view === 'daily') el('mkTblLabel')?.focus({preventScroll:true});
    }
  } catch(e){ console.warn('Market: refresh after ASIN removal', e); H().toast('Đã xóa ASIN. Tải lại trang để cập nhật giao diện.'); }
}
// ASINs of the table and the export: the local filters, minus the groups switched off in the chart legend
function shownItems(l, c){ const off = l._barOff; return off ? c.vis.filter(it => !off.names.has(off.d.get(it))) : c.vis; }
function drawTable(l, c){
  const T = S.tbl, dims = specDims(l), pinOK = l.kind === 'asin';
  const canRemove = canRemoveCompetitor(l);
  const msOK = D.kx.ok && c.vis.some(it => D.kx.prod.has(it.asin));
  const sub = lineSub(l), srOK = msOK && !!sub.low;
  const cols = [['brand', 'Brand'], ['asin', 'ASIN'], ...dims.map(d => [d.key, d.label]), ['price', 'Giá hiện tại', 1], ['bb', 'Buy Box'], ['d30', 'vs TB 30D', 1], ['d90', 'vs TB 90D', 1], ...(pinOK ? [['units', 'Units ' + periodL('daily'), 1]] : []),
    ...(msOK ? [['msold', 'Bán/tháng', 1]] : []), ['bsr', 'BSR', 1], ...(srOK ? [['srank', 'Sub Rank', 1, `Hạng trong sub-category ${sub.name} (Keepa)`]] : []), ['rating', 'Rating', 1]];
  const tv = shownItems(l, c);
  const rows = tv.map(it => {
    const buybox = kp(it, 'buybox_current'), lowestNew = kp(it, 'new_current'), kx = D.kx.prod.get(it.asin);
    const useNew = !it.y4a && !(buybox > 0) && lowestNew > 0;
    const cur = useNew ? lowestNew : buybox, a30 = kp(it, useNew ? 'new_avg30' : 'buybox_30d'), a90 = kp(it, useNew ? 'new_avg90' : 'buybox_90d');
    return {it, kx, brand:it.brand, asin:it.asin, price:cur, useNew, d30: cur > 0 && a30 > 0 ? cur / a30 - 1 : NaN, d90: cur > 0 && a90 > 0 ? cur / a90 - 1 : NaN, units:unitsIn(it, c),
      msold: kx && isNum(kx.monthly_sold) ? kx.monthly_sold : NaN, bsr:kp(it, 'sales_rank'), bb:bbRank(it), bsrD:bsrMove(it.asin), sr:srOK ? subRankNow(it.asin, sub) : null, srD:srOK && subOwn(it.asin, sub) ? bsrMove(it.asin, D.srank) : {d:NaN}, rating: isNum(it.rating) ? it.rating : NaN}; });
  const val = (r, k) => { if(k.startsWith('spec:')){ const v = dimBy(l, k).get(r.it); return Array.isArray(v) ? v.length : v; } return k === 'srank' ? r.sr.v : r[k]; };
  if(!cols.some(x => x[0] === T.k)){ T.k = pinOK ? 'units' : 'brand'; T.d = pinOK ? -1 : 1; }
  rows.sort((a, b) => { const x = val(a, T.k), y = val(b, T.k); if(typeof x === 'number' || typeof y === 'number'){ const nx = isNum(x), ny = isNum(y); return nx && ny ? T.d * (x - y) : nx ? -1 : ny ? 1 : 0; } return T.d * natCmp(x, y); });
  if(!isNum(rows[0] && rows[0].units) && T.k === 'units') rows.sort((a, b) => (msOK ? (isNum(b.msold) ? b.msold : -1) - (isNum(a.msold) ? a.msold : -1) : 0) || (b.it.y4a - a.it.y4a) || natCmp(a.brand, b.brand));
  const dchg = (v, alertDown) => !isNum(v) ? '<span class="mk-mut">—</span>' : Math.abs(v) < .005 ? '<span class="mk-mut">0%</span>' : `<span class="${v < 0 ? (alertDown ? 'mk-warn' : 'mk-mut') : 'mk-mut'}" style="font-weight:${Math.abs(v) >= DROP ? 800 : 400}">${v < 0 ? '▼' : '▲'} ${Math.abs(v * 100).toFixed(1)}%</span>`;
  const t = el('mkTbl');
  t.tHead.innerHTML = '<tr><th>#</th>' + cols.map(([k, n, num, tip]) => `<th data-sort="${esc(k)}"${num ? ' class="num"' : ''}${tip ? ` title="${esc(tip)}"` : ''}>${esc(n)}${T.k === k ? (T.d === 1 ? ' ↑' : ' ↓') : ''}</th>`).join('') + (canRemove ? '<th scope="col" class="mk-remove-col">Xóa</th>' : '') + '</tr>';
  t.tBodies[0].innerHTML = rows.map((r, i) => { const it = r.it, col = colorOf(l, it.brand);
    const specs = dims.map(d => { const v = d.get(it); const gap = `<td><button type="button" class="mk-link warn" data-map="${esc(it.asin)}" title="Gắn spec cho ASIN này">${UNM}</button></td>`; return Array.isArray(v) ? (v.length ? `<td title="${esc(v.join(', '))}">${v.length} mục</td>` : gap) : v === UNM ? gap : `<td>${esc(v)}</td>`; }).join('');
    const ttl = (it.title || (r.kx && r.kx.title) || '').slice(0, 140), mainSub = r.kx && isNum(r.kx.main_sub_rank) ? `#${fN(r.kx.main_sub_rank)} trong ${r.kx.main_sub_category || 'sub-category'}` : '';
    const move = (m, what) => (isNum(m.d) && Math.abs(m.d) >= .005 ? ` <small class="${m.d < 0 ? 'mk-up' : 'mk-dn'}" title="${what} ${esc(m.txt)} (Keepa; hạng nhỏ hơn = bán tốt hơn)">${m.d < 0 ? '▲' : '▼'}${Math.abs(m.d * 100).toFixed(0)}%</small>` : '');
    return `<tr class="${it.y4a ? 'y4a' : ''}" title="${esc(ttl)}">
      <td class="mk-mut">${i + 1}</td><td style="color:${it.y4a ? '#C2540A' : col === C.other ? C.ink : col};font-weight:800">${esc(it.brand)}</td>
      <td>${amz(it.asin)}${it.sku ? ` <small>${esc(it.sku)}</small>` : ''}</td>${specs}
      <td class="num">${isNum(r.price) ? f$2(r.price) + (r.useNew ? ' <small class="mk-mut">New</small>' : '') : '<span class="mk-mut">—</span>'}</td>${bbCell(it)}<td class="num">${dchg(r.d30, !it.y4a)}</td><td class="num">${dchg(r.d90, !it.y4a)}</td>
      ${pinOK ? `<td class="num">${isNum(r.units) ? fN(r.units) : '<span class="mk-mut">—</span>'}</td>` : ''}${msOK ? `<td class="num" title="Amazon &quot;bought in past month&quot; (Keepa API): ngưỡng dưới, không phải số chính xác">${isNum(r.msold) ? fN(r.msold) + '+' : '<span class="mk-mut" title="Dưới 50 hoặc Amazon không hiện">—</span>'}</td>` : ''}<td class="num"${mainSub && !srOK ? ` title="${esc(mainSub)}"` : ''}>${isNum(r.bsr) ? '#' + Math.round(r.bsr).toLocaleString('en-US') : '<span class="mk-mut">—</span>'}${move(r.bsrD, 'BSR')}</td>
      ${srOK ? `<td class="num" title="${esc(r.sr.tip)}">${isNum(r.sr.v) ? '#' + Math.round(r.sr.v).toLocaleString('en-US') : '<span class="mk-mut">—</span>'}${move(r.srD, 'Sub Rank')}</td>` : ''}
      <td class="num">${isNum(r.rating) ? r.rating.toFixed(1) + '★' + (isNum(kp(it, 'rating_count')) ? ` <small>(${fN(kp(it, 'rating_count'))})</small>` : '') : '<span class="mk-mut">—</span>'}</td>
      ${canRemove ? `<td class="mk-remove-col">${it.y4a ? '' : `<button type="button" class="mk-remove-asin" data-remove-competitor="${esc(it.asin)}" title="Không phải đối thủ — xóa khỏi PL" aria-label="Xóa ASIN ${esc(it.asin)} khỏi product line (không phải đối thủ)"${pendingAsinRemovals.has(l.cat + '|' + it.asin) ? ' disabled' : ''}>${REMOVE_ASIN_ICON}</button>`}</td>` : ''}</tr>`; }).join('')
    || `<tr><td colspan="${cols.length + 1 + Number(canRemove)}" class="v2-note" style="text-align:center;padding:18px">${(l.items || []).length ? 'Không có ASIN nào khớp bộ lọc. Bỏ bớt lọc trong product line.' : 'Danh sách ASIN của Market chưa có ASIN nào cho line này.'}</td></tr>`;
}
// Buy Box of an ASIN from Keepa: who holds it (Amazon or not) or none; Amazon's own offer and the lowest New price in the tooltip
const bbRank = it => (!it.keepa ? NaN : it.keepa.buybox_current == null ? 0 : it.keepa.buybox_seller === 'Amazon' ? 2 : 1);
function bbCell(it){
  const k = it.keepa; if(!k) return '<td class="mk-mut" title="ASIN chưa có trong file Keepa">—</td>';
  const tip = [k.amazon_current != null ? 'Amazon bán ' + f$2(+k.amazon_current) : 'Amazon không bán', k.new_current != null ? 'giá New thấp nhất ' + f$2(+k.new_current) : ''].filter(Boolean).join(' · ');
  const row = it.row, di = !!row && row.channel === 'DI';
  if(k.buybox_current == null && k.src === 'api' && !it.y4a) return `<td class="mk-mut" title="${esc('Keepa chưa trả dữ liệu Buy Box · ' + tip)}">—</td>`;
  if(k.buybox_current == null) return `<td title="${esc('Không có Buy Box · ' + tip)}"><span class="mk-pill" style="${it.y4a ? 'background:var(--red-bg);color:var(--red)' : 'background:#EEF1F5;color:var(--muted)'}">Không có</span></td>`;
  if(k.buybox_seller === 'Amazon') return `<td title="${esc(tip)}">Amazon</td>`;
  return `<td title="${esc(tip)}"${di ? ' class="mk-dn" style="font-weight:800"' : ''}>${di ? 'Không phải Amazon' : 'Seller'}</td>`;
}
// BSR change of one of our ASINs: last day of the Keepa rank history against the earliest of the last 7 days
const rankFrom = () => { const ds = D.rankDays; return ds.length ? ds[Math.max(0, ds.length - 8)] : null; };
function bsrMove(asin, ranks = D.rank){
  const m = ranks.get(asin), d0 = rankFrom(), ds = D.rankDays; if(!m || ds.length < 2) return {d:NaN};
  const a = m.get(d0), b = m.get(ds[ds.length - 1]);
  return isNum(a) && isNum(b) && a > 0 ? {d: b / a - 1, txt: `#${fN(a)} (${dmy(d0)}) → #${fN(b)} (${dmy(ds[ds.length - 1])})`} : {d:NaN};
}

// Sub-category whose rank is the line's Sub Rank: set in "Cấu hình line", else the one most of its ASINs rank in
// (market_lines.main_sub_category); id = its Keepa category id, to read sub_ranks of ASINs ranked there too.
const subKey = v => String(v || '').trim().toLowerCase();
function lineSub(l){
  const name = String(schemaOf(l).sub || D.marketLines.get(l.name)?.main_sub_category || '').trim(), low = subKey(name);
  let id = null;
  if(low) for(const p of D.kx.prod.values()) if(p.main_sub_category_id != null && subKey(p.main_sub_category) === low){ id = String(p.main_sub_category_id); break; }
  return {name, low, id};
}
// the ASIN's own main sub-category is the line's: its daily Sub Rank (keepa_daily) is a rank there
const subOwn = (asin, sub) => !!sub.low && subKey(D.kx.prod.get(asin)?.main_sub_category) === sub.low;
// current Sub Rank of an ASIN in the line's sub-category: its main one, else its rank there from sub_ranks
function subRankNow(asin, sub){
  const p = D.kx.prod.get(asin); if(!p || !sub.low) return {v:NaN, tip:''};
  const other = isNum(+p.main_sub_rank) && p.main_sub_rank != null ? `#${fN(+p.main_sub_rank)} trong ${p.main_sub_category || 'sub-category chính của ASIN'}` : '';
  if(subOwn(asin, sub) && other) return {v:+p.main_sub_rank, tip:other};
  let sr = p.sub_ranks; if(typeof sr === 'string') try { sr = JSON.parse(sr); } catch(e){ sr = null; }
  const v = sr && sub.id != null && sr[sub.id] != null ? +sr[sub.id] : NaN;
  return isNum(v) && v > 0 ? {v, tip:`#${fN(v)} trong ${sub.name}` + (other ? ` · sub-category chính của ASIN: ${other}` : '')}
    : {v:NaN, tip: other ? `Không xếp hạng trong ${sub.name} · ${other}` : 'Keepa chưa có Sub Rank'};
}

// ---- competitor price-drop alerts (Keepa)
const DEAL_AMS_HELP = 'Lượt mua tháng qua do Amazon hiển thị (Keepa mới nhất) · dấu + = tối thiểu';
function dealAms(asin){
  const sold = D.kx.prod.get(asin)?.monthly_sold;
  return isNum(sold) && sold > 0 ? sold : 0;
}
function dealAmsCell(asin){
  const sold = dealAms(asin);
  return sold
    ? `<td class="num">${fN(sold)}+</td>`
    : '<td class="num mk-mut">—</td>';
}
const dealDefaultDir = key => ['brand', 'spec', 'type', 'disc', 'status'].includes(key) ? 1 : -1;
const dealRecent = (a, b, api) => api ? b.t0 - a.t0 : String(b.upd).localeCompare(String(a.upd));
function sortedDeals(l, rows, api){
  const {sort, dir} = S.deal;
  const by = {
    brand: s => s.it.brand + ' ' + s.it.asin,
    ams: s => dealAms(s.it.asin) || null,
    spec: s => specSummary(l, s.it),
    type: s => s.label || DEAL_T[s.type] || s.type,
    badge: s => amazonBadge(s.deal) || null,
    ref: s => s.ref > 0 ? s.ref : null,
    avg: s => s.a30 > 0 ? s.a30 : null,
    price: s => s.cur > 0 ? s.cur : null,
    disc: s => s.d,
    upd: s => api ? s.t0 : s.upd,
    end: s => s.t1,
    status: s => ({new:0, active:1, ended:2})[s.status],
  };
  const valueOf = by[sort] || by.disc;
  const missing = value => value == null || value === '' || (typeof value === 'number' && !isNum(value));
  return rows.map(row => ({row, value:valueOf(row)})).sort((a, b) => {
    const aMissing = missing(a.value), bMissing = missing(b.value);
    if(aMissing !== bMissing) return aMissing ? 1 : -1;
    if(!aMissing){
      const diff = typeof a.value === 'number' ? a.value - b.value : natCmp(a.value, b.value);
      if(diff) return dir * diff;
    }
    return sort === 'disc' && !api ? 0 : dealRecent(a.row, b.row, api);
  }).map(x => x.row);
}
function dealTableHead(table, api, canEdit){
  const cols = [
    ['brand', 'Competitor / ASIN'], ['ams', 'AMS', true, DEAL_AMS_HELP], ['spec', 'Specs'],
    [api ? 'type' : null, 'Loại deal'], ...(api ? [['badge', 'Badge']] : []), ['ref', api ? 'Giá thường' : 'Giá tham chiếu (TB 90D)', true],
    ...(api ? [] : [['avg', 'TB 30D', true]]),
    ['price', api ? 'Giá deal' : 'Giá hiện tại', true], ['disc', 'Mức giảm', true],
    ['upd', api ? 'Bắt đầu' : 'Keepa cập nhật'], ...(api ? [['end', 'Kết thúc']] : []),
    ['status', 'Status'], ...(canEdit ? [[null, 'Thao tác']] : []),
  ];
  table.tHead.innerHTML = '<tr>' + cols.map(([key, label, numeric, tip]) => {
    const active = key === S.deal.sort, asc = S.deal.dir === 1;
    const direction = active ? ` aria-sort="${asc ? 'ascending' : 'descending'}"` : '';
    const button = key
      ? `<button class="mk-deal-sort" type="button" data-deal-sort="${key}" aria-label="Sắp xếp theo ${esc(label)}"${tip ? ` title="${esc(tip)}"` : ''}>${esc(label)}${active ? ` <span aria-hidden="true">${asc ? '↑' : '↓'}</span>` : ''}</button>`
      : esc(label);
    return `<th scope="col"${numeric ? ' class="num"' : ''}${direction}>${button}</th>`;
  }).join('') + '</tr>';
  const {sort, dir} = S.deal;
  el('mkDealS').value = ['disc', 'upd', 'ams'].includes(sort) && dir === dealDefaultDir(sort) ? sort : 'column';
  return cols.length;
}
function drawDeals(l, c){
  el('mkDealUpd').innerHTML = '';
  el('mkDealAdd').innerHTML = canTrackAsins(l) ? '<button type="button" class="btn small" data-act="track-asins" title="Thêm ASIN đối thủ còn thiếu để theo dõi giá (giá, ảnh, số bán/tháng, deal)">' + (root.ttAsinPlus || '') + 'Thiếu ASIN?</button>' : '';
  if(D.kx.ok) return drawDealsApi(l, c);
  el('mkDealHidden').innerHTML = '';
  const F = S.deal, all = c.signals, act = all.filter(s => s.status !== 'ended');
  const list = sortedDeals(l, all.filter(s => F.f === 'all' || (F.f === 'active' ? s.status !== 'ended' : s.status === F.f)), false);
  el('mkDealF').value = F.f;
  const comp = c.vis.filter(it => !it.y4a), inK = comp.filter(it => it.keepa && it.keepa.buybox_current != null).length;
  el('mkDealStrip').innerHTML = [['Đang giảm giá', act.length, `/${inK} ASIN đối thủ có giá Keepa`], ['Mới giảm', act.filter(s => s.status === 'new').length, 'dưới cả TB 30 ngày'], ['Giảm sâu nhất', act.length ? pc(Math.min(...act.map(s => s.d))) : '—', 'so với TB 90 ngày'], ['Đã về giá cũ', all.filter(s => s.status === 'ended').length, '']]
    .map(([k, v, s]) => `<div><small>${k}</small><b>${v}</b><span>${s}</span></div>`).join('');
  const st = {new:['new', 'MỚI GIẢM'], active:['act', 'ĐANG GIẢM'], ended:['end', 'ĐÃ VỀ GIÁ CŨ']};
  const table = el('mkDeals');
  const colCount = dealTableHead(table, false, false);
  table.tBodies[0].innerHTML = list.map(s => `<tr><td><b style="color:${colorOf(l, s.it.brand) === C.other ? C.ink : colorOf(l, s.it.brand)}">${esc(s.it.brand)}</b> <small style="color:var(--muted)">${amz(s.it.asin)}</small></td>${dealAmsCell(s.it.asin)}<td>${esc(specSummary(l, s.it)) || '<span class="mk-mut">—</span>'}</td>
      <td><span class="mk-pill pend">Pending</span></td><td class="num">${f$2(s.ref)}</td><td class="num">${isNum(s.a30) ? f$2(s.a30) : '—'}</td><td class="num"><b>${f$2(s.cur)}</b></td>
      <td class="num" style="font-weight:800;color:${s.d <= -DROP ? '#B84E00' : 'var(--muted)'}">${pc(s.d)}</td><td>${s.upd ? dmy(String(s.upd).slice(0, 10)) + ' ' + String(s.upd).slice(11, 16) : '—'}</td><td><span class="mk-pill ${st[s.status][0]}">${st[s.status][1]}</span></td></tr>`).join('')
    || `<tr><td colspan="${colCount}" class="v2-note" style="text-align:center;padding:18px">${!comp.length ? 'Danh sách ASIN của Market chưa có ASIN đối thủ cho line này.' : !inK ? 'Chưa có ASIN đối thủ nào của line này trong file Keepa.' : 'Không có ASIN đối thủ nào khớp trạng thái này.'}</td></tr>`;
}

// "Thiếu ASIN?" (asin-track.js, RPC market_track_asins): a PIC adds competitor ASINs the line is missing, as
// competitors fetched by Keepa for price only (fetch_mode 'lite'). They join the line's ASIN list right away; their
// price, image and deals arrive with the Keepa fetch the RPC asks for (a few minutes), seen after a reload.
const marketLineOn = cat => !!cat && !!D.marketLines.get(cat) && D.marketLines.get(cat).active !== false;
const canTrackAsins = l => !!(MARKET_REMOTE && root.ttTrackAsins && canEditMarket() && marketLineOn(l.cat));
function trackAsins(l){
  if(!canTrackAsins(l)) return;
  const lines = [...new Set(D.lines.map(x => x.cat).filter(marketLineOn))].sort((a, b) => a.localeCompare(b, undefined, {numeric:true}));
  root.ttTrackAsins({sb, lines, line:l.cat, onDone: async (r, cat) => {
    const added = r.added || [];
    if(!added.length) return;
    if(!D.marketAsins.has(cat)) D.marketAsins.set(cat, new Map());
    added.forEach(asin => {
      D.marketAsinRemovals?.get(cat)?.delete(asin);
      D.marketAsins.get(cat).set(asin, {product_line:cat, asin, role:'competitor', fetch_mode:'lite', active:true, attrs:{}, specs:{}});
    });
    try { buildLines(); if(root.V2.activeTab === 'mk') await refresh(); }
    catch(e){ console.warn('Market: refresh after adding ASINs', e); }
  }});
}
// deals from keepa_deals: what kind, from when to when, how deep
const fTime = ms => { if(!isNum(ms)) return '—'; const d = new Date(ms); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const fDur = h => !isNum(h) ? '' : h < 48 ? Math.round(h) + ' giờ' : Math.round(h / 24) + ' ngày';
const canManageDeals = () => MARKET_REMOTE && canEditMarket();
const dealWrites = new WeakSet();
async function toggleDeal(button){
  if(!canManageDeals()) return;
  const deal = D.kx.deals[+button.dataset.dealAt];
  if(!deal || dealWrites.has(deal)) return;
  dealWrites.add(deal);
  button.disabled = true;
  const hidden = !deal.hidden;
  try {
    const data = await marketRpc('market_hide_deal', {p_asin:deal.asin, p_type:deal.type, p_start:deal.start_utc, p_hidden:hidden});
    Object.assign(deal, Array.isArray(data) ? data[0] : data, {hidden});
    H().toast(hidden ? 'Đã ẩn deal.' : 'Đã hiện lại deal.');
  } catch(e){ H().toast('Không cập nhật được deal: ' + (e.message || e)); return; }
  finally { dealWrites.delete(deal); button.disabled = false; }
  if(S.view === 'daily') await renderDaily();
}
function drawDealsApi(l, c){
  const F = S.deal, all = c.signals, act = all.filter(s => s.status !== 'ended'), now = Date.now();
  const hidden = c.deals.filter(s => s.deal.hidden), canEdit = canManageDeals();
  const list = sortedDeals(l, F.hidden ? hidden : all.filter(s => F.f === 'all' || (F.f === 'active' ? s.status !== 'ended' : s.status === F.f)), true);
  [['active', 'Đang chạy'], ['new', 'Mới bắt đầu'], ['ended', 'Đã kết thúc']].forEach(([v, t]) => { const o = el('mkDealF').querySelector(`option[value="${v}"]`); if(o) o.textContent = t; });
  const so = el('mkDealS').querySelector('option[value="upd"]'); if(so) so.textContent = 'Mới bắt đầu nhất';
  el('mkDealF').value = F.f; el('mkDealF').disabled = !!F.hidden;
  el('mkDealHidden').innerHTML = hidden.length || F.hidden ? `<button type="button" class="btn small" data-act="show-hidden-deals" aria-pressed="${!!F.hidden}">${F.hidden ? 'Quay lại danh sách deal' : 'Đã ẩn (' + hidden.length + ')'}</button>` : '';
  const comp = c.vis.filter(it => !it.y4a), inK = comp.filter(it => D.kx.prod.has(it.asin)).length, actA = new Set(act.map(s => s.it.asin)).size;
  const types = Object.keys(DEAL_T).map(t => [t, act.filter(s => s.type === t).length]).filter(x => x[1]).map(([t, n]) => `${n} ${DEAL_T[t].toLowerCase()}`).join(' · ');
  el('mkDealTitle').innerHTML = act.length ? `${actA} ASIN đối thủ đang có deal` : 'Không ASIN đối thủ nào đang có deal';
  // the latest Keepa fetch over the line's competitor ASINs (not one time per ASIN), shown under the table
  const lastAt = comp.map(it => D.kx.prod.get(it.asin)?.fetched_at).filter(Boolean).sort().pop();
  el('mkDealUpd').innerHTML = lastAt && root.ttLastUpdate ? root.ttLastUpdate(lastAt) : '';
  setInfo('mkDealHint', `Từ lịch sử giá Keepa của ${inK}/${comp.length} ASIN đối thủ. Giảm giá = giá Buy Box (hoặc New thấp nhất) thấp hơn trung vị 30 ngày trước đó từ ${D.kx.meta ? D.kx.meta.deal_pct : 10}%; deal kết thúc khi trung vị 30 ngày bắt kịp giá mới (~2 tuần). Gồm cả lightning deal và coupon. Amazon deal = deal Amazon đang gắn badge trên trang sản phẩm (BD = Limited time deal, Countdown = deal đếm ngược, Prime Day, Prime exclusive…), theo Keepa ghi nhận ở mỗi lần tải; một đợt giảm giá trùng thời gian với Amazon deal của cùng ASIN được gộp vào Amazon deal. Giờ theo máy bạn · Keepa tải lúc ${D.kx.meta ? fTime(Date.parse(D.kx.meta.built_at)) : '—'}.`);
  const ended = all.filter(s => s.status === 'ended');
  el('mkDealStrip').innerHTML = [['Đang có deal', actA, types || `/${inK} ASIN đối thủ có lịch sử Keepa`], ['Mới bắt đầu', act.filter(s => s.status === 'new').length, 'trong 3 ngày qua'],
    ['Giảm sâu nhất', act.some(s => isNum(s.d)) ? pc(Math.min(...act.map(s => s.d).filter(isNum))) : '—', 'trong các deal đang chạy'], ['Đã kết thúc', ended.length, `trong 30 ngày${ended.length ? ' · TB ' + fDur(sum(ended, s => s.hours || 0) / ended.length) : ''}`]]
    .map(([k, v, s]) => `<div><small>${k}</small><b>${v}</b><span>${s}</span></div>`).join('');
  const st = {new:['new', 'MỚI'], active:['act', 'ĐANG CHẠY'], ended:['end', 'ĐÃ KẾT THÚC']};
  const table = el('mkDeals'), colCount = dealTableHead(table, true, canEdit);
  table.tBodies[0].innerHTML = list.slice(0, 300).map(s => { const bc = colorOf(l, s.it.brand) === C.other ? C.ink : colorOf(l, s.it.brand);
    return `<tr><td><b style="color:${bc}">${esc(s.it.brand)}</b> <small style="color:var(--muted)">${amz(s.it.asin)}</small></td>${dealAmsCell(s.it.asin)}<td>${esc(specSummary(l, s.it)) || '<span class="mk-mut">—</span>'}</td>
      <td><span class="mk-dk k-${dealKind(s.deal)}"${s.type === 'amazon_deal' ? ` title="Badge Amazon đang gắn trên trang sản phẩm: ${esc(s.deal.badge || s.deal.deal_type || '')} (Keepa ${esc(s.deal.deal_type || '')})"` : ''}>${esc(s.label || DEAL_T[s.type] || s.type)}${s.coupon ? ' ' + esc(s.coupon) : ''}</span>${isNum(+s.deal.percent_claimed) && s.deal.percent_claimed != null ? ` <small class="mk-mut">đã bán ${+s.deal.percent_claimed}%</small>` : ''}${s.deal.ends_utc && s.status !== 'ended' ? ` <small class="mk-mut">hết ${fTime(utcMs(s.deal.ends_utc))}</small>` : ''}</td><td>${s.type === 'amazon_deal' && amazonBadge(s.deal) ? `<span class="mk-amzb">${esc(amazonBadge(s.deal))}</span>` : '<span class="mk-mut">—</span>'}</td><td class="num">${isNum(s.ref) && s.ref > 0 ? f$2(s.ref) : '—'}</td><td class="num"><b>${isNum(s.cur) && s.cur > 0 ? f$2(s.cur) : '—'}</b></td>
      <td class="num" style="font-weight:800;color:${isNum(s.d) && s.d <= -.1 ? '#B84E00' : 'var(--muted)'}">${isNum(s.d) ? pc(s.d) : '—'}</td><td>${fTime(s.t0)}</td>
      <td>${s.status === 'ended' ? fTime(s.t1) + ` <small class="mk-mut">${fDur(s.hours)}</small>` : `<small class="mk-mut">đã ${fDur((now - s.t0) / 36e5)}</small>`}</td><td><span class="mk-pill ${st[s.status][0]}">${st[s.status][1]}</span></td>
      ${canEdit ? `<td><button type="button" class="mk-link" data-act="toggle-deal" data-deal-at="${D.kx.deals.indexOf(s.deal)}"${dealWrites.has(s.deal) ? ' disabled' : ''}>${s.deal.hidden ? 'Hiện lại' : 'Ẩn deal'}</button></td>` : ''}</tr>`; }).join('')
    || `<tr><td colspan="${colCount}" class="v2-note" style="text-align:center;padding:18px">${F.hidden ? 'Không có deal đã ẩn trong phạm vi này.' : !comp.length ? 'Danh sách ASIN của Market chưa có ASIN đối thủ cho line này.' : !inK ? 'Chưa có ASIN đối thủ nào của line này trong Keepa API.' : 'Không có deal nào khớp trạng thái này.'}</td></tr>`;
}

// ---- action center: rule-based signals, each with the number behind it
function drawActions(l, c){
  const out = [], add = (sev, title, detail) => out.push({sev, title, detail});
  // 1) competitor gaining share
  if(c.grain && c.b){
    const sh = keys => { const set = new Set(keys), by = new Map(); let tot = 0; c.obs.forEach(o => { if(!set.has(o.key)) return; by.set(o.brand, (by.get(o.brand) || 0) + o.rev); tot += o.rev; }); return {by, tot}; };
    const A = sh(c.cur), B = sh(c.prev);
    const gain = [...A.by].filter(([b]) => b !== 'Yes4All').map(([b, v]) => ({b, now: A.tot ? v / A.tot : 0, was: B.tot ? (B.by.get(b) || 0) / B.tot : 0})).map(x => ({...x, d: x.now - x.was})).sort((a, b) => b.d - a.d)[0];
    const yNow = A.tot ? (A.by.get('Yes4All') || 0) / A.tot : NaN, yWas = B.tot ? (B.by.get('Yes4All') || 0) / B.tot : NaN;
    if(gain && gain.d >= .01) add('red', 'Đối thủ đang lấy thêm share', `${esc(gain.b)} ${pp(gain.d)} (${fP(gain.was)} → ${fP(gain.now)})${isNum(yNow) && isNum(yWas) ? ` · Yes4All ${pp(yNow - yWas)}` : ''} so với ${esc(c.prevLabel)}`);
    else add('green', 'Không đối thủ nào tăng share đáng kể', `Mức tăng lớn nhất ${gain ? esc(gain.b) + ' ' + pp(gain.d) : '—'} so với ${esc(c.prevLabel)}`);
  } else add('gray', 'Biến động share của đối thủ', c.grain ? 'Chưa đủ dữ liệu kỳ so sánh để tính' : 'Data unavailable: nguồn chưa có chuỗi thời gian theo brand');
  // 2) Yes4All priced above comparable competitors (Keepa, same value of the first spec when there is one)
  { const d0 = specDims(l).find(d => d.type !== 'multi'), comp = c.vis.filter(it => !it.y4a && isNum(kp(it, 'buybox_current'))), hi = [];
    c.vis.filter(it => it.y4a && isNum(kp(it, 'buybox_current'))).forEach(it => { const g = d0 ? d0.get(it) : null, peers = comp.filter(x => !d0 || g === UNM || d0.get(x) === g).map(x => kp(x, 'buybox_current')); if(peers.length < 2) return; const med = median(peers), p = kp(it, 'buybox_current'); if(p > med * 1.1) hi.push({it, p, med, g}); });
    const anyY = c.vis.some(it => it.y4a && isNum(kp(it, 'buybox_current')));
    if(hi.length) add('amber', `${hi.length} ASIN Yes4All đang cao hơn đối thủ cùng nhóm trên 10%`, hi.sort((a, b) => b.p / b.med - a.p / a.med).slice(0, 3).map(x => `${esc(x.it.sku || x.it.asin)} ${f$2(x.p)} vs trung vị ${f$2(x.med)}${x.g && x.g !== UNM ? ' (' + esc(x.g) + ')' : ''}`).join(' · '));
    else if(anyY && comp.length >= 2) add('green', 'Giá Yes4All trong mặt bằng đối thủ', `Không ASIN nào cao hơn trung vị đối thủ${d0 ? ' cùng ' + esc(d0.label) : ''} trên 10% (Buy Box Keepa)`);
    else add('gray', 'So giá Yes4All với đối thủ', 'Data unavailable: chưa đủ giá Keepa của Yes4All và đối thủ trong line này');
  }
  // 3) growing spec value where Yes4All is absent or under-indexed
  { const d0 = l.kind === 'asin' ? specDims(l).find(d => d.type !== 'multi') : null;
    if(d0 && c.b){
      const cs = new Set(c.cur), ps = new Set(c.prev), g = new Map(); let T = 0, Y = 0;
      c.obs.forEach(o => { const v = d0.get(o.ent); if(v === UNM) return; const e = g.get(v) || {now:0, was:0, y:0}; if(cs.has(o.key)){ e.now += o.rev; T += o.rev; if(o.y4a){ e.y += o.rev; Y += o.rev; } } else if(ps.has(o.key)) e.was += o.rev; g.set(v, e); });
      const S0 = T ? Y / T : 0, mg = c.b.rev ? c.a.rev / c.b.rev - 1 : 0;
      const opp = [...g].map(([v, e]) => ({v, gr: e.was ? e.now / e.was - 1 : NaN, sh: T ? e.now / T : 0, ys: e.now ? e.y / e.now : 0})).filter(x => isNum(x.gr) && x.gr > Math.max(mg, 0) + .05 && x.sh >= .05 && x.ys < S0 * .5).sort((a, b) => b.gr - a.gr)[0];
      if(opp) add('green', `Cơ hội ở ${esc(d0.label)} ${esc(opp.v)}`, `Tăng ${pc(opp.gr)} (thị trường ${pc(mg)}), chiếm ${fP(opp.sh)} doanh thu, Yes4All mới có ${fP(opp.ys)} share ở nhóm này`);
      else add('gray', 'Variation tăng trưởng cao', `Không nhóm ${esc(d0.label)} nào vừa tăng nhanh hơn thị trường vừa thiếu Yes4All`);
    } else if(l.vr.length){
      const rev = l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)), T = sum(rev, r => +r.value || 0), by = new Map(); rev.forEach(r => { const e = by.get(r.variation) || {t:0, y:0}; e.t += +r.value || 0; if(isY4A(r.brand)) e.y += +r.value || 0; by.set(r.variation, e); });
      const gapV = [...by].filter(([, e]) => T && e.t / T >= .1 && !e.y).sort((a, b) => b[1].t - a[1].t);
      if(gapV.length) add('amber', `${gapV.length} variation lớn chưa có Yes4All`, gapV.slice(0, 3).map(([v, e]) => `${esc(v)} (${fP(e.t / T)} market size)`).join(' · ') + ` · ${esc(l.snapPeriod)}`);
      else add('gray', 'Variation chưa có Yes4All', 'Không variation nào từ 10% market size mà thiếu Yes4All');
    } else add('gray', 'Variation tăng trưởng cao', 'Data unavailable: cần số bán theo spec của từng ASIN');
  }
  // 4) inventory limiting growth (live stock cover of the line's SKUs)
  { const low = y4Skus(l).filter(r => r.docBand === 'OOS' || r.docBand === 'DOC <14d').sort((a, b) => (a.docDays || 0) - (b.docDays || 0));
    if(low.length) add('red', `${low.length} SKU Yes4All sắp hết hàng`, low.slice(0, 4).map(r => `${esc(r.sku)} ${r.docBand === 'OOS' ? 'OOS' : 'còn ' + Math.round(r.docDays) + ' ngày'}`).join(' · ') + (low.length > 4 ? ` · +${low.length - 4} SKU` : ''));
    else if(l.skus.length) add('green', 'Tồn kho không giới hạn tăng trưởng', `Không SKU nào trong ${y4Skus(l).length} SKU của line có DOC dưới 14 ngày`);
    else add('gray', 'Tồn kho Yes4All', 'Line này không có SKU của team trong dashboard');
  }
  // 5) Buy Box of Yes4All's ASINs (Keepa): no Buy Box at all, or a Vendor (DI) ASIN whose Buy Box is not Amazon's
  { const seen = new Set(), ys = y4Skus(l).filter(r => r.asin && !seen.has(r.asin) && seen.add(r.asin)), none = [], lost = [], miss = [];
    ys.forEach(r => { const k = D.keepa.get(r.asin); if(!k){ miss.push(r); return; } if(k.buybox_current == null) none.push(r); else if(r.channel === 'DI' && k.buybox_seller && k.buybox_seller !== 'Amazon') lost.push(r); });
    const inK = ys.length - miss.length, at = D.keepaAt ? ' · Keepa ' + dmy(D.keepaAt.slice(0, 10)) : '', missTxt = miss.length ? ` · ${miss.length} ASIN chưa có trong Keepa` : '';
    if(none.length || lost.length) add('red', `${none.length + lost.length} ASIN Yes4All có vấn đề Buy Box`, [...none.map(r => `${esc(r.sku)} không có Buy Box`), ...lost.map(r => `${esc(r.sku)} (DI) Buy Box không thuộc Amazon`)].slice(0, 4).join(' · ') + (none.length + lost.length > 4 ? ` · +${none.length + lost.length - 4}` : '') + missTxt + at);
    else if(inK) add('green', 'Buy Box của Yes4All ổn', `${inK} ASIN có trong Keepa đều có Buy Box${ys.some(r => r.channel === 'DI') ? ', ASIN DI do Amazon giữ' : ''}${missTxt}${at}`);
    else add('gray', 'Buy Box Yes4All', ys.length ? `Data unavailable: ${ys.length} ASIN của line chưa có trong file Keepa` : 'Line này không có ASIN Yes4All');
  }
  const ic = {red:'!', amber:'◇', green:'↗', gray:'·'}, nR = out.filter(a => a.sev === 'red').length, nA = out.filter(a => a.sev === 'amber').length;
  el('mkActTitle').textContent = nR || nA ? [nR ? nR + ' việc cần xử lý' : '', nA ? nA + ' việc cần theo dõi' : ''].filter(Boolean).join(', ') + (out.some(a => a.sev === 'green') ? ', phần còn lại ổn' : '')
    : out.some(a => a.sev === 'green') ? 'Không có tín hiệu cần xử lý ngay' : 'Chưa đủ dữ liệu để rút tín hiệu';
  const nG = out.filter(a => a.sev === 'gray').length;
  if(nG && nG < out.length) el('mkActTitle').textContent += ` · ${nG}/${out.length} tín hiệu chưa đủ dữ liệu`;
  el('mkActions').innerHTML = out.map(a => `<div class="mk-alert ${a.sev}"><i>${ic[a.sev]}</i><div><b>${a.title}</b><span>${a.detail}</span></div></div>`).join('');
}
// ---- report helpers: verdict wording, brand share bar, market mosaic
const moveTxt = (v, pts) => !isNum(v) ? '' : Math.abs(v) < .0005 ? '<span class="mk-mut">gần như không đổi</span>'
  : `<span class="${sgn(v)}">${v > 0 ? 'tăng' : 'giảm'} ${Math.abs(v * 100).toFixed(1)}${pts ? 'pp' : '%'}</span>`;
const pathHTML = parts => parts.filter(Boolean).map(x => `<span>${esc(x)}</span>`).join('');
// Run the one entrance animation of a block (the orange fills grow), then take the class away so redraws stay still
function animateOnce(host, key){ if(!host || D['anim_' + key]) return; D['anim_' + key] = true; host.classList.add('mk-anim'); setTimeout(() => host.classList.remove('mk-anim'), 1800); }
// 100% bar of the brands of a line: Yes4All first, then by size; brands under 2.5% are grouped. by = Map brand → value.
function shareBar(l, by, prevY, fv){
  const rows = [...by].filter(([, v]) => v > 0).map(([b, v]) => ({b, v})), T = sum(rows, r => r.v);
  if(!T) return '';
  rows.sort((a, b) => (b.b === 'Yes4All') - (a.b === 'Yes4All') || b.v - a.v);
  const big = rows.filter(r => r.b === 'Yes4All' || r.v / T >= .025), small = rows.filter(r => !big.includes(r));
  if(small.length) big.push({b: small.length + ' brand nhỏ', v: sum(small, r => r.v), other:true});
  const y = rows.find(r => r.b === 'Yes4All'), col = r => (r.other ? '#C9D1DC' : colorOf(l, r.b));
  return `<div class="mk-share"><div class="bar" role="img" aria-label="Share theo brand: ${esc(big.map(r => r.b + ' ' + fP(r.v / T)).join(', '))}">${big.map((r, i) => `<span style="flex:${r.v} 1 0" title="${esc(r.b + ': ' + fv(r.v) + ' · ' + fP(r.v / T))}"><i style="background:${col(r)};animation-delay:${i * 50}ms"></i></span>`).join('')}${y && isNum(prevY) && prevY > 0 ? `<u style="left:${Math.min(99.5, prevY * 100).toFixed(2)}%" title="Share Yes4All ${esc(cmpL())}: ${fP(prevY)}"></u>` : ''}</div>
    <div class="lab">${big.map(r => { const s = r.v / T; return `<div style="flex:${r.v} 1 0">${s >= .055 || (r.b === 'Yes4All' && s >= .03) ? `<b style="color:${r.b === 'Yes4All' ? 'var(--y4a-ink)' : C.ink}">${esc(r.b)}</b><span>${fP(s)}</span>` : ''}</div>`; }).join('')}</div></div>`;
}
function drawDailyHero(l, c){
  const hero = el('mkDHero'), by = new Map(), fv = v => fSz(l, v), act = c.signals.filter(s => s.status !== 'ended');
  el('mkDPath').innerHTML = pathHTML(['Daily · PIC view', S.pic || 'Tất cả PIC', l.name]);
  let T = 0, Y = 0, prevY = NaN, lede = [];
  if(c.grain){
    const cs = new Set(c.cur); c.obs.forEach(o => { if(cs.has(o.key)) by.set(o.brand, (by.get(o.brand) || 0) + o.rev); });
    T = c.a.rev; Y = c.a.yrev; prevY = c.b && c.b.rev ? c.b.yrev / c.b.rev : NaN;
    lede.push(`Thị trường ${fv(T)} trong ${esc(c.label)}${c.b && c.b.rev ? `, ${moveTxt(T / c.b.rev - 1)} so với ${esc(c.prevLabel)}` : ''}.`);
  } else if(l.vr.length){
    l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)).forEach(r => { const b = brandName(r.brand); by.set(b, (by.get(b) || 0) + (+r.value || 0)); });
    T = sum([...by.values()]); Y = by.get('Yes4All') || 0;
    lede.push(`Market size ${fN(T)} theo file nghiên cứu (${esc(l.snapPeriod || '1 kỳ')}, chưa có chuỗi thời gian).`);
  }
  const share = T ? Y / T : NaN, rank = [...by].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]).map(x => x[0]), top = rank.find(b => b !== 'Yes4All');
  el('mkDVerdict').innerHTML = !T ? `<span class="nm">${esc(l.name)}</span> chưa có số liệu thị trường`
    : Y > 0 ? `Yes4All chiếm <span class="y">${fP(share)}</span> thị trường <span class="nm">${esc(l.name)}</span>${isNum(prevY) ? `, share ${moveTxt(share - prevY, true)}` : ''}`
    : `Yes4All chưa có số bán trong thị trường <span class="nm">${esc(l.name)}</span> ở kỳ này`;
  if(T && rank.length) lede.push(Y > 0 ? `Yes4All đứng #${rank.indexOf('Yes4All') + 1}/${rank.length} brand${top ? `, lớn nhất là <b>${esc(top)}</b> với ${fP(by.get(top) / T)}` : ''}.` : top ? `Lớn nhất là <b>${esc(top)}</b> với ${fP(by.get(top) / T)}.` : '');
  if(!T) lede.push(l.kind === 'tables' ? 'Chưa có số bán Helium 10 cho các ASIN của line này.' : 'Line này chưa có danh sách ASIN thị trường.');
  if(D.kx.ok){ const n = new Set(act.map(s => s.it.asin)).size; if(c.vis.some(it => !it.y4a && D.kx.prod.has(it.asin))) lede.push(n ? `<b>${n}</b> ASIN đối thủ đang có deal (giảm giá, lightning deal hoặc coupon).` : 'Không ASIN đối thủ nào đang có deal.'); }
  else if(c.vis.some(it => !it.y4a && it.keepa)) lede.push(act.length ? `<b>${act.length}</b> ASIN đối thủ đang bán dưới giá TB 90 ngày từ ${Math.round(DROP * 100)}%.` : 'Không ASIN đối thủ nào đang giảm giá sâu.');
  el('mkDLede').innerHTML = lede.filter(Boolean).join(' ');
  el('mkDShare').innerHTML = shareBar(l, by, prevY, fv);
  animateOnce(hero, 'daily');
}
const marketTipValue = (label, value, cls = '') => `<span class="mk-numeric-tip-row"><span>${esc(label)}</span><b class="${cls}">${esc(value)}</b></span>`;
function mosaicHTML(rows){
  const T = sum(rows, s => s.size); if(!T) return '';
  const cols = rows.map((s, i) => { const f = s.size / T, sh = isNum(s.share) ? s.share : 0, pv = isNum(s.shareD) ? s.share - s.shareD : NaN, wide = f >= .045;
    const tipId = 'mkMosaicTip' + i;
    const period = s.w?.cur?.length ? `<span class="mk-mosaic-tip-meta">${esc(winLabel(s.w.cur))}</span>` : '';
    const compare = isNum(s.shareD) ? `<span class="mk-mosaic-tip-meta">So với ${esc(s.w?.prev?.length ? winLabel(s.w.prev) : cmpL())}</span>
      ${marketTipValue('Share kỳ so sánh', fP(pv))}${marketTipValue('Thay đổi share', pp(s.shareD), sgn(s.shareD))}` : '';
    const lab = sh >= .14 ? `<b class="in" style="bottom:calc(${(sh * 100).toFixed(2)}% - 21px)">${fP(sh, 0)}</b>` : `<b style="bottom:calc(${(Math.max(sh, isNum(pv) ? pv : 0) * 100).toFixed(2)}% + 4px)">${fP(sh, sh < .1 ? 1 : 0)}</b>`;
    return `<button type="button" class="mk-mc${s.key === S.line ? ' cur' : ''}" style="flex-grow:${f.toFixed(5)}" data-line="${esc(s.key)}" aria-label="Mở deep dive ${esc(s.name)}" aria-describedby="${tipId}">
      <span class="fill" aria-hidden="true"><i style="height:${(sh * 100).toFixed(2)}%;animation-delay:${i * 45}ms"></i>${isNum(pv) ? `<u style="bottom:${(pv * 100).toFixed(2)}%"></u>` : ''}${wide ? lab : ''}</span>
      <span class="mk-pop" id="${tipId}" role="tooltip"><b class="mk-mosaic-tip-title">${esc(s.name)}</b>${period}
        ${marketTipValue('Quy mô thị trường', f$(s.size))}
        ${marketTipValue('Tỷ trọng trong phạm vi', fP(f))}
        ${marketTipValue('Share Yes4All', fP(s.share))}
        ${compare}
      </span>
    </button>`; }).join('');
  const xs = rows.map(s => { const f = s.size / T; return `<div class="${s.key === S.line ? 'cur' : ''}" style="flex-grow:${f.toFixed(5)}">${f >= .045 ? `<b title="${esc(s.name)}">${esc(s.name)}</b><span>${f$(s.size)}${isNum(s.shareD) ? ` · <em class="${sgn(s.shareD)}" style="font-style:normal;font-weight:700">${pp(s.shareD)}</em>` : ''}</span>` : ''}</div>`; }).join('');
  return `<div class="mk-mosaic"><div class="mk-mos-y" aria-hidden="true">${[0, 25, 50, 75, 100].map(v => `<span style="bottom:${v}%">${v}%</span>`).join('')}</div><div class="mk-mos" role="group" aria-label="Market mosaic theo product line">${cols}</div><div class="mk-mos-x">${xs}</div></div>`;
}
// a Keepa line whose competitors are exactly another line's: one market, counted once in the portfolio totals
const dupMkt = s => !!(s.l && (s.l.dupOf || (s.l.kx && s.l.kx.dupOf)));
function heroChange(label, delta, current, previous){
  const tip = marketTipValue('Kỳ hiện tại', f$(current)) + marketTipValue(cmpL(), f$(previous));
  return `<div class="mk-hstat"><div class="mk-hstat-label">${label}${info(tip, 'Số liệu ' + label)}</div>
    <strong class="mk-hstat-value ${sgn(delta)}">${pc(delta)}</strong></div>`;
}
function heroShareChange(label, s, loss){
  const before = s.share - s.shareD;
  const amount = loss ? f$(-s.shareD * s.size) : '';
  const tip = marketTipValue('Share Yes4All kỳ này', fP(s.share)) + marketTipValue('Share ' + cmpL(), fP(before))
    + (loss ? marketTipValue('Quy mô thị trường kỳ này', f$(s.size)) + '<span>Doanh thu hụt theo đà thị trường = mức giảm share × quy mô thị trường kỳ này.</span>' : '');
  return `<div class="mk-hstat line"><div class="mk-hstat-label">${label}${info(tip, 'Số liệu ' + label)}</div>
    <div class="mk-hstat-value"><strong class="name">${esc(s.name)}</strong><strong class="${sgn(s.shareD)}">${pp(s.shareD)}</strong></div>
    ${loss ? `<small><b>${amount}</b> hụt so với mức giữ nguyên share</small>` : ''}</div>`;
}
function drawHero(stats){
  const ser = stats.filter(s => s.series && !s.unitOnly && s.size > 0 && !dupMkt(s)).sort((a, b) => b.size - a.size), cmpd = ser.filter(s => s.prevSize > 0);
  const size = sum(ser, s => s.size), y = sum(ser, s => s.yRev), share = size ? y / size : NaN;
  const sizeC = sum(cmpd, s => s.size), prevC = sum(cmpd, s => s.prevSize), yC = sum(cmpd, s => s.yRev), yP = sum(cmpd, s => s.yPrev);
  const growth = prevC ? sizeC / prevC - 1 : NaN, shareD = prevC && sizeC ? yC / sizeC - yP / prevC : NaN, yG = yP ? yC / yP - 1 : NaN;
  el('mkHPath').innerHTML = pathHTML(['Managerial view', S.pic ? 'PIC ' + S.pic : 'Tất cả PIC', S.main || 'Portfolio', isCustom('managerial') ? winLabel(rangeMonths('managerial')) : isYtd('managerial') ? 'YTD' : periodL('managerial') + ' gần nhất']);
  el('mkHVerdict').innerHTML = ser.length ? `Yes4All chiếm <span class="y">${fP(share)}</span> của ${f$(size)} thị trường${isNum(shareD) ? `, share ${moveTxt(shareD, true)} so với ${cmpL()}` : ''}`
    : stats.some(s => s.l.months.length) ? `Chưa line nào đủ số thị trường cho ${isCustom('managerial') ? 'kỳ ' + periodL('managerial') : periodL('managerial') === 'YTD' ? 'YTD' : periodL('managerial') + ' gần nhất'}` : 'Phạm vi này chưa có product line nào có market data theo tháng';
  const R = [];
  let scope = '';
  if(ser.length){
    const nk = ser.filter(s => s.l.src === 'keepa').length;
    scope = `${ser.length} product line có market data theo $${nk ? ` (${nk} line ước tính từ Keepa, market size là ngưỡng dưới)` : ''}, ${isCustom('managerial') ? `tính trên ${winLabel(rangeMonths('managerial'))} (kỳ chọn ${periodL('managerial')}, làm tròn theo tháng)` : isYtd('managerial') ? 'mỗi line tính từ tháng 1 tới tháng mới nhất mà nguồn của nó có (YTD)' : `mỗi line tính trên ${periodL('managerial')} gần nhất mà nguồn của nó có`}.`;
    if(cmpd.length){
      R.push(heroChange('Tăng trưởng thị trường', growth, sizeC, prevC), heroChange('Doanh thu Yes4All', yG, yC, yP));
    }
    if(cmpd.length < ser.length) scope += ` ${cmpd.length}/${ser.length} line đủ kỳ so sánh.`;
    const byD = cmpd.filter(s => isNum(s.shareD)).sort((a, b) => b.shareD - a.shareD), up = byD[0], dn = byD[byD.length - 1];
    if(up && up.shareD > .001) R.push(heroShareChange('Tăng share nhiều nhất', up, false));
    if(dn && dn.shareD < -.001) R.push(heroShareChange('Mất share nhiều nhất', dn, true));
  } else R.push(`<p class="mk-lede">${stats.some(s => s.l.months.length) ? `Chưa line nào có đủ số thị trường theo tháng cho ${esc(isCustom('managerial') ? 'kỳ ' + periodL('managerial') : periodL('managerial'))}. Scorecard bên dưới vẫn có GMV và CM3 nội bộ của những tháng có số.`
    : 'Market size, share và tăng trưởng cần số bán Helium 10 theo tháng. Scorecard bên dưới vẫn có GMV và CM3 nội bộ.'}</p>`);
  el('mkHeroScope').innerHTML = info(esc(scope), 'Phạm vi và kỳ so sánh');
  el('mkHLede').innerHTML = R.join('');
  const left = stats.filter(s => (s.series && s.unitOnly) || s.snap).length, none = stats.filter(s => !s.series && !s.snap).length;
  el('mkMosaic').innerHTML = ser.length ? mosaicHTML(ser) + `<div class="mk-key"><span><i style="background:var(--y4a)"></i>Share Yes4All</span><span><i style="background:var(--comp)"></i>Đối thủ</span><span><u></u>Share ${esc(cmpL())}</span><span>Độ rộng cột = market size</span>${left || none ? `<span>Không lên mosaic: ${[left ? left + ' line chỉ 1 kỳ hoặc tính theo units' : '', none ? none + ' line chưa có market data' : ''].filter(Boolean).join(', ')}</span>` : ''}</div>` : '';
  animateOnce(el('mkHero'), 'mgr');
}
// Keepa daily history from the start of the chart period (a week of margin), and at least the last 40 days for the
// 7-day rank change of the ASIN table: a 3-month view loads about 4 months instead of the whole history since 2023.
function dailyFrom(l){
  const c = dailyCtx(l), recent = addDaysIso(todayISO(), -40), start = c.cur.length ? addDaysIso(String(c.cur[0]).slice(0, 10), -7) : recent;
  return start < recent ? start : recent;
}
function updateDailyRanks(l){
  if(l.ranksLoading) return;
  const from = dailyFrom(l);
  if(l.ranksReady && l.ranksFrom <= from) return;
  l.ranksLoading = true;
  const asins = l.items.map(it => it.asin);
  Promise.all([loadLegacyRanks(), loadKeepaDaily(asins, from)]).then(() => {
    l.ranksLoading = false;
    l.ranksReady = !!D.legacyRanks && (!D.kx.ok || asins.every(a => !D.kx.prod.has(a) || kxCovers(a, from)));
    l.ranksFrom = from;
    if(root.V2.activeTab !== 'mk' || S.view !== 'daily' || S.line !== l.key || lineBy(l.key) !== l) return;
    const c = dailyCtx(l);
    if(c.grain || l.vr.length) drawBar(l, c);
    drawTable(l, c);
  }).catch(e => { l.ranksLoading = false; console.warn('Market: BSR', e); });
}
async function renderDaily(){
  const host = el('mkDaily');
  const l = lineBy(S.line);
  if(!l){ host.innerHTML = '<div class="empty">Không có product line nào có dữ liệu thị trường trong phạm vi PIC / Main PL này. Đổi phạm vi, hoặc mở Managerial view để xem số nội bộ.</div>'; host.dataset.built = ''; return; }
  if(!host.dataset.built){ buildDaily(); host.dataset.built = '1'; }
  if(!l.items) el('mkDKpis').innerHTML = '<div class="v2-note">Đang tải bảng ASIN của ' + esc(l.name) + '…</div>';
  await ensureItems(l);
  if(S.line !== l.key || S.view !== 'daily' || lineBy(l.key) !== l) return;
  updateDailyRanks(l);
  const c = dailyCtx(l);
  const noMkt = !c.grain && !l.vr.length;   // nothing from a research file: keep the frame, say what is missing
  el('mkMixBody').hidden = noMkt; el('mkTblHead').classList.toggle('first', noMkt); el('mkNoMkt').hidden = !noMkt;
  el('mkNoMkt').innerHTML = noMkt ? `<div class="card">${pending('Pending data integration', `${esc(l.name)} chưa có số bán và giá của đối thủ theo thời gian (${l.kind === 'tables' ? 'chưa có số bán Helium 10 cho các ASIN của line' : 'chưa có danh sách ASIN thị trường'}). Sales mix và share sẽ hiện ở đây khi có nguồn. Bên dưới là các ASIN của line với giá, BSR, rating hiện tại từ Keepa; GMV và CM3 của line xem ở Managerial view.`)}</div>` : '';
  (S.lastRange || (S.lastRange = {})).daily = c.range;
  if(el('mkPeriodRng')) el('mkPeriodRng').innerHTML = c.range ? `<b>${esc(c.label)}</b> · ${c.cur.length} ${c.grain === 'week' ? 'tuần' : 'tháng'}` : c.grain ? '<span class="mk-warn">không có dữ liệu trong kỳ này</span>' : '';
  drawLocal(el('mkLocalD'), l, c); drawDailyHero(l, c); drawDailyKpis(l, c); drawActions(l, c);
  l._barOff = null; if(!noMkt) drawBar(l, c);
  drawTable(l, c); drawDeals(l, c);
}

// ---------------------------------------------------------------- Managerial view
function buildMgr(){
  el('mkMgr').innerHTML = `
    <section class="card mk-hero" id="mkHero">
      <div class="mk-path" id="mkHPath"></div>
      <div class="mk-hero-title"><h2 class="mk-verdict" id="mkHVerdict"></h2><span class="mk-ib" id="mkHeroScope"></span></div>
      <div class="mk-hsummary" id="mkHLede"></div>
      <div id="mkMosaic"></div>
      <div class="mk-ribbon" id="mkMKpis"></div>
    </section>
    <div class="mk-ch"><h2 id="mkQTitle">Chất lượng tăng trưởng</h2></div>
    <div class="mk-g2">
      <div class="card"><div class="mk-head"><div class="mk-tt"><h3>Market opportunity map</h3><span class="mk-ib" id="mkMapSub"></span></div><div class="mk-ctl"><span id="mkMapModeW"></span></div></div>
        <div id="mkMap" class="plot" style="min-height:420px"></div><div class="mk-note" id="mkMapNote"></div></div>
      <div class="card mk-gapc"><div class="mk-tt"><h3 id="mkGapTitle">Growth gap theo product line</h3><span class="mk-ib">${info('Tăng trưởng Yes4All − tăng trưởng thị trường, cùng nguồn và cùng kỳ; cùng một thang cho hai nhóm.')}</span></div><div id="mkGap"></div><div id="mkGapNote"></div></div>
    </div>
    <div class="mk-ch"><h2><span id="mkScoreTitle">Portfolio scorecard</span><span class="mk-ib" id="mkScoreSub"></span></h2></div>
    <div class="card" style="padding:0 !important;overflow:hidden"><div class="tablewrap" id="mkScoreWrap" style="max-height:230px;border:0;border-radius:0"><table id="mkScore"><thead></thead><tbody></tbody></table></div></div>
    <section class="card mk-hero mk-deep" id="mkDeep">
      <div class="top"><div style="min-width:0;flex:1"><div class="mk-path" id="mkDeepPath"></div><h2 class="mk-verdict" id="mkDeepName"></h2></div><div class="mk-ctl" id="mkDeepCtl"></div></div>
      <p class="mk-lede" id="mkDeepRead"></p>
      <div id="mkLocalM" style="margin-top:14px"></div>
      <div id="mkLShare"></div>
      <div class="mk-ribbon" id="mkLKpis"></div>
    </section>
    <div class="mk-ch"><h2 id="mkMixTitle2">Cơ cấu thị trường và vị thế giá</h2></div>
    <div class="mk-g2 mk-mixrow">
      <div class="card"><div class="mk-head"><div class="mk-tt"><h3 id="mkMixTitle">Market mix theo spec</h3><span class="mk-ib" id="mkMixSub"></span></div><div class="mk-ctl"><label for="mkMixDim">Theo</label><select id="mkMixDim"></select><span id="mkMixMetricW"></span></div></div>
        <div class="tablewrap" style="max-height:420px"><table id="mkMix"><thead></thead><tbody></tbody></table></div></div>
      <div class="card"><div class="mk-head"><div class="mk-tt"><h3 id="mkLandTitle">Giá vs số bán · competitive landscape</h3><span class="mk-ib" id="mkLandSub"></span></div><div class="mk-ctl"><span id="mkLandModeW"></span></div></div>
        <div class="mk-legend" id="mkLandLg" style="justify-content:flex-start;margin:0 0 4px"></div><div id="mkLand" class="plot" style="min-height:330px"></div><div class="readout" id="mkLandRead"></div></div>
    </div>
    <div class="mk-ch"><h2>Nếu đổi giá, CM3 và số bán thay đổi ra sao<span class="mk-ib">${info('CM3 theo cost stack Lane V9.8 của từng SKU; số bán ước tính theo độ co giãn giá.')}</span></h2></div>
    <div class="card" id="mkCalcCard"></div>`;
}
const whyNoCm3 = s => !s.skus ? 'Không có SKU của team' : !D.int ? (D.intErr ? 'Data unavailable' : 'Đang tải sales nội bộ…') : !isNum(s.cm3) ? 'SKU chưa có cost stack' : '';
function drawMKpis(stats){
  const h = H(), ser = stats.filter(s => s.series && !s.unitOnly && !dupMkt(s)), nu = stats.filter(s => s.series && s.unitOnly).length, nd = stats.filter(dupMkt).length, cmpd = ser.filter(s => s.prevSize > 0), snap = stats.filter(s => s.snap);
  const size = sum(ser, s => s.size), y = sum(ser, s => s.yRev), sizeC = sum(cmpd, s => s.size), prevC = sum(cmpd, s => s.prevSize), yC = sum(cmpd, s => s.yRev), yP = sum(cmpd, s => s.yPrev);
  const share = size ? y / size : NaN, shareP = prevC ? yP / prevC : NaN, shareNow = sizeC ? yC / sizeC : NaN;
  const cl = stats.filter(s => s.cm3G > 0), cm3 = sum(cl, s => s.cm3$), cg = sum(cl, s => s.cm3G), clp = cl.filter(s => s.cm3GP > 0);
  const cm3D = clp.length ? sum(clp, s => s.cm3$) / sum(clp, s => s.cm3G) - sum(clp, s => s.cm3$P) / sum(clp, s => s.cm3GP) : NaN;
  const lose = cmpd.filter(s => s.shareD < 0), opp = sum(lose, s => -s.shareD * s.size);
  const scope = `${ser.length} line có chuỗi tháng theo $${snap.length || nu || nd ? ` · không cộng ${[snap.length ? snap.length + ' line chỉ 1 kỳ' : '', nu ? nu + ' line tính theo units' : '', nd ? nd + ' line trùng thị trường với line khác' : ''].filter(Boolean).join(', ')}` : ''}`;
  const off = (k, why) => tile(k, 'Data unavailable', why, true);
  el('mkMKpis').innerHTML = [
    ser.length ? tile('Total market size', f$(size), `<span>${scope}</span>`) : off('Total market size', 'Phạm vi này chưa có product line nào có market data theo tháng'),
    cmpd.length ? tile('Market growth', `<span class="${sgn(sizeC / prevC - 1)}">${pc(sizeC / prevC - 1)}</span>`, `<span>so với ${cmpL()} · ${cmpd.length}/${ser.length} line đủ kỳ</span>`) : off('Market growth', 'Chưa đủ dữ liệu kỳ so sánh'),
    ser.length ? tile('Y4A market share', fP(share), `<span>Yes4All ${f$(y)} trong ${f$(size)}</span>`) : off('Y4A market share', 'Chưa có market data'),
    cmpd.length ? tile('Share change', `<span class="${sgn(shareNow - shareP)}">${pp(shareNow - shareP)}</span>`, `<span>${fP(shareP)} → ${fP(shareNow)}${cmpd.length < ser.length ? ` · chỉ ${cmpd.length}/${ser.length} line đủ kỳ so sánh` : ''}</span>`) : off('Share change', 'Chưa đủ dữ liệu kỳ so sánh'),
    cg > 0 ? tile('CM3 % (Y4A)', fP(cm3 / cg), `${isNum(cm3D) ? h.deltaHtml(cm3 / cg, cm3 / cg - cm3D, false, true) : ''}<span>CM3 ${f$(cm3)} · ${cl.length} line có SKU của team</span>`) : off('CM3 % (Y4A)', !D.int && !D.intErr ? 'Đang tải sales nội bộ…' : 'Không có SKU có cost stack trong phạm vi'),
    cmpd.length ? tile('Revenue opportunity', f$(opp), `<span>${lose.length ? lose.length + ' line đang mất share: ' + esc(lose.sort((a, b) => a.shareD * a.size - b.shareD * b.size).slice(0, 2).map(s => s.name).join(', ')) : 'Không line nào mất share'}</span>`) : off('Revenue opportunity', 'Chưa đủ dữ liệu kỳ so sánh'),
  ].join('');
}
const MAP_MIN_GMV = 2000, MAP_LABELS = 8;   // opportunity map: least Yes4All GMV a month to be placed, how many lines get a label
const mapDot = c => `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${c};border:1px solid #fff;margin-right:5px"></span>`;
// axis range around the data that always shows both sides of zero (the quadrant lines)
const mapRange = v => { const lo = Math.min(0, ...v), hi = Math.max(0, ...v), sp = Math.max(hi - lo, 2), p = sp * .1; return [Math.min(lo - p, -sp * .12), Math.max(hi + p, sp * .12)]; };
// labels in priority order, each only where it does not cover a label already placed; the rest show on hover
function mapLabels(host, names, X, Y, D, xr, yr, logX, prio){
  const W = (host.clientWidth || 700) - 74, Hh = (host.clientHeight || 420) - 56;
  const fx = v => ((logX ? Math.log10(v) : v) - xr[0]) / (xr[1] - xr[0]) * W, fy = v => (1 - (v - yr[0]) / (yr[1] - yr[0])) * Hh;
  const boxes = [], text = names.map(() => ''), pos = names.map(() => 'top center');
  names.map((n, i) => i).sort((a, b) => prio(b) - prio(a)).forEach(i => {
    if(boxes.length >= MAP_LABELS) return;
    const w = names[i].length * 6.2 + 8, x = fx(X[i]), y = fy(Y[i]), r = D[i] / 2;
    for(const up of (Y[i] < 0 ? [false, true] : [true, false])){
      const b = {l:x - w / 2, r:x + w / 2, t:up ? y - r - 16 : y + r + 2}; b.b = b.t + 14;
      if(boxes.some(o => b.l < o.r && b.r > o.l && b.t < o.b && b.b > o.t)) continue;
      boxes.push(b); text[i] = names[i]; pos[i] = up ? 'top center' : 'bottom center'; return;
    }
  });
  return {text, pos};
}
// hover cards of the opportunity map: numbers formatted here, one idea per line, changes in green / red
const mapHL = cols => ({bgcolor:'#fff', bordercolor:cols, align:'left', font:{size:12, color:C.ink, family:'Calibri, Segoe UI, Roboto, Arial, sans-serif'}});
const mapD = (v, f) => (isNum(v) ? `<span style="color:${v > 5e-4 ? C.good : v < -5e-4 ? C.bad : C.muted}"><b>${f(v)}</b></span>` : '<span style="color:#98A2B3">—</span>');
const mapD$ = v => mapD(v, x => (x >= 0 ? '+' : '−') + f$(Math.abs(x)));
const mapSub = t => `<span style="color:#667085;font-size:11px">${t}</span>`;
const mapTipQ = s => `<b style="font-size:13px">${esc(s.name)}</b><br><span style="color:${QUAD[s.q].col}"><b>● ${QUAD[s.q].label}</b></span><br>`
  + `<br>Share Yes4All  <b>${fP(s.share)}</b>  ${mapD(s.shareD, pp)}`
  + `<br>CM3 %  <b>${fP(s.cm3)}</b>  ${mapD(s.cm3D, pp)}   CM3 $ ${mapD$(s.cm3$D)}`
  + `<br>GMV Yes4All  <b>${f$(s.gmv)}</b>   Market  <b>${fSz(s.l, s.size)}</b>`
  + `<br>${mapSub('Thay đổi so với ' + cmpL())}`;
const mapTipA = s => `<b style="font-size:13px">${esc(s.name)}</b><br>`
  + `<br>Market  <b>${f$(s.size)}</b>  ${mapD(s.growth, pc)}`
  + `<br>Yes4All  <b>${f$(s.yRev)}</b>   share <b>${fP(s.share)}</b>  ${mapD(s.shareD, pp)}`
  + `<br>${mapSub('Thay đổi so với ' + cmpL())}`;
const SCORE_ROWS = 5;   // rows of the portfolio scorecard shown before it scrolls
function drawMap(stats){
  const h = H(), host = el('mkMap'), mode = S.map, hi = s => s.key === S.line;
  el('mkMapModeW').innerHTML = seg('mkMapMode', [['quality', 'Chất lượng tăng trưởng'], ['attract', 'Độ hấp dẫn thị trường']], mode);
  const note = t => ({text:t, showarrow:false, xref:'paper', yref:'paper', x:.5, y:.5, font:{size:13, color:C.muted}});
  let data, layout, out = [];
  if(mode === 'quality'){
    // a CM3 change on a few hundred dollars of GMV is noise: lines under MAP_MIN_GMV a month stay off the map (listed below it)
    const nM = s => (s.iw && s.iw.cur ? s.iw.cur.length : periodN('managerial')), small = s => !(s.gmv / nM(s) >= MAP_MIN_GMV);
    const pts = stats.filter(s => isNum(s.shareD) && isNum(s.cm3D) && !small(s)), mx = Math.max(1, ...pts.map(s => s.gmv || 0));
    const X = pts.map(s => s.shareD * 100), Y = pts.map(s => s.cm3D * 100), xr = mapRange(X), yr = mapRange(Y), xm = Math.max(1, ...X.map(Math.abs)), ym = Math.max(1, ...Y.map(Math.abs));
    const DM = pts.map(s => 10 + 30 * Math.sqrt((s.gmv || 0) / mx));
    out = stats.filter(s => !pts.includes(s) && (s.series || s.snap)).map(s => [s.name, !isNum(s.shareD) ? (s.snap ? 'nguồn chỉ 1 kỳ' : 'thiếu kỳ so sánh') : !isNum(s.cm3D) ? whyNoCm3(s) || 'thiếu CM3 kỳ so sánh' : `GMV Yes4All dưới ${f$(MAP_MIN_GMV)}/tháng`]);
    // labels: the line open in the deep dive first, then big GMV and points far from the centre
    const LB = mapLabels(host, pts.map(s => s.name), X, Y, DM, xr, yr, false, i => (hi(pts[i]) ? 9 : 0) + Math.sqrt((pts[i].gmv || 0) / mx) + .8 * Math.max(Math.abs(X[i]) / xm, Math.abs(Y[i]) / ym));
    data = [{type:'scatter', mode:'markers+text', x:X, y:Y, text:LB.text, textposition:LB.pos, textfont:{size:11, color:C.ink}, cliponaxis:false,
      marker:{size:DM, color:pts.map(s => QUAD[s.q].col), opacity:.82, line:{width:pts.map(s => (hi(s) ? 3 : 1.4)), color:pts.map(s => (hi(s) ? C.navy : '#fff'))}},
      customdata:pts.map(s => [s.key]), hovertext:pts.map(mapTipQ), hoverlabel:mapHL(pts.map(s => QUAD[s.q].col)),
      hovertemplate:'%{hovertext}<extra></extra>'}];
    const zone = (x0, x1, y0, y1, q) => ({type:'rect', xref:'x', yref:'y', x0, x1, y0, y1, fillcolor:QUAD[q].bg, opacity:.6, line:{width:0}, layer:'below'});
    const corner = (x, y, q, xa, ya) => ({x, y, xref:'paper', yref:'paper', text:QUAD[q].label, showarrow:false, xanchor:xa, yanchor:ya, font:{size:11, color:QUAD[q].col}});
    layout = h.lay({showlegend:false, hovermode:'closest', margin:{l:58, r:16, t:12, b:44},
      xaxis:h.ax({range:xr, ticksuffix:'pp', zeroline:true, zerolinecolor:'#A3ACB8', title:{text:'Share Δ so với ' + cmpL(), font:{size:11, color:C.muted}}}),
      yaxis:h.ax({range:yr, ticksuffix:'pp', zeroline:true, zerolinecolor:'#A3ACB8', title:{text:'Δ CM3 %', font:{size:11, color:C.muted}}}),
      shapes:[zone(0, xr[1], 0, yr[1], 'scale'), zone(0, xr[1], yr[0], 0, 'buy'), zone(xr[0], 0, 0, yr[1], 'invest'), zone(xr[0], 0, yr[0], 0, 'fix')],
      annotations: pts.length ? [corner(.99, .98, 'scale', 'right', 'top'), corner(.99, .02, 'buy', 'right', 'bottom'), corner(.01, .98, 'invest', 'left', 'top'), corner(.01, .02, 'fix', 'left', 'bottom')]
        : [note(!D.int && !D.intErr ? 'Đang tải sales nội bộ để tính CM3…' : 'Chưa có product line nào đủ cả Share Δ và Δ CM3 %')]});
    setInfo('mkMapSub', 'Ngang = Share Δ, dọc = Δ CM3 % của SKU Yes4All cùng kỳ, bong bóng = GMV Yes4All. Nhãn chỉ hiện khi không chồng, rê chuột để xem line khác; bấm bong bóng mở deep dive.<br><br>' + Object.values(QUAD).map(q => mapDot(q.col) + `<b>${q.label}</b>: ${q.desc}`).join('<br>'), true);
  } else {
    const pts = stats.filter(s => s.series && !s.unitOnly && isNum(s.growth) && s.size > 0), mx = Math.max(1, ...pts.map(s => s.yRev || 0));
    out = stats.filter(s => !pts.includes(s) && (s.series || s.snap)).map(s => [s.name, s.snap ? 'nguồn chỉ 1 kỳ' : s.unitOnly ? 'nguồn tính theo units' : 'thiếu kỳ so sánh']);
    const col = s => !isNum(s.shareD) ? C.other : s.shareD >= 0 ? C.good : C.bad;
    const XA = pts.map(s => s.size), YA = pts.map(s => s.growth * 100), DA = pts.map(s => 10 + 32 * Math.sqrt((s.yRev || 0) / mx));
    const lx = XA.map(Math.log10), xrA = pts.length ? [Math.min(...lx) - .15, Math.max(...lx) + .15] : [3, 7], yrA = mapRange(YA);
    const LA = mapLabels(host, pts.map(s => s.name), XA, YA, DA, xrA, yrA, true, i => (hi(pts[i]) ? 9 : 0) + Math.sqrt((pts[i].yRev || 0) / mx));
    data = [{type:'scatter', mode:'markers+text', x:XA, y:YA, text:LA.text, textposition:LA.pos, textfont:{size:11, color:C.ink}, cliponaxis:false,
      marker:{size:DA, color:pts.map(col), opacity:.8, line:{width:pts.map(s => (hi(s) ? 3 : 1.4)), color:pts.map(s => (hi(s) ? C.navy : '#fff'))}},
      customdata:pts.map(s => [s.key]), hovertext:pts.map(mapTipA), hoverlabel:mapHL(pts.map(col)),
      hovertemplate:'%{hovertext}<extra></extra>'}];
    layout = h.lay({showlegend:false, hovermode:'closest', margin:{l:58, r:16, t:12, b:44},
      xaxis:h.ax({type:'log', range:xrA, tickprefix:'$', tickformat:'~s', title:{text:'Market size (log)', font:{size:11, color:C.muted}}}),
      yaxis:h.ax({range:yrA, ticksuffix:'%', zeroline:true, zerolinecolor:'#A3ACB8', title:{text:'Market growth so với ' + cmpL(), font:{size:11, color:C.muted}}}),
      annotations: pts.length ? [] : [note('Chưa có product line nào đủ kỳ so sánh để tính tăng trưởng')]});
    setInfo('mkMapSub', 'Ngang = market size (log), dọc = tăng trưởng thị trường, bong bóng = doanh thu Yes4All theo nguồn thị trường (Helium 10, hoặc ước tính Keepa ở line gắn nhãn Keepa). Nhãn chỉ hiện khi không chồng, rê chuột để xem line khác; bấm bong bóng mở deep dive.<br><br>' + mapDot(C.good) + '<b>Yes4All tăng share</b><br>' + mapDot(C.bad) + '<b>Yes4All mất share</b><br>' + mapDot(C.other) + '<b>Chưa có kỳ so sánh share</b>', true);
  }
  // Plotly.react keeps stale text points when the point set changes (labels went missing): draw the map from scratch
  if(host._fullLayout && root.Plotly) { try { Plotly.purge(host); } catch(e){} }
  h.draw(host, data, layout);
  if(host.removeAllListeners) host.removeAllListeners('plotly_click');
  if(host.on) host.on('plotly_click', ev => { const k = ev.points && ev.points[0] && ev.points[0].customdata && ev.points[0].customdata[0]; if(k) pickLine(k, true); });
  const inner = stats.filter(s => !s.series && !s.snap).length;
  const why = new Map(); out.forEach(([n, r]) => why.set(r, [...(why.get(r) || []), n]));
  const miss = [out.length ? `${out.length} line không lên map` : '', inner ? `${inner} line chưa có market data` : ''].filter(Boolean).join(' · ');
  el('mkMapNote').innerHTML = miss ? esc(miss) + info([...why].map(([r, ns]) => `<b>${esc(r)}</b> (${ns.length}): ${esc(ns.join(', '))}`).concat(inner ? [`<b>Chưa có market data</b> (${inner}): xem scorecard`] : []).join('<br>'), 'Line không lên map') : '';
}
// Growth gap bars in two halves (faster / slower than the market), one scale for both, each half scrolls on its own.
function drawGap(stats){
  const rows = stats.filter(s => isNum(s.gap)).sort((a, b) => b.gap - a.gap), mx = Math.max(.01, ...rows.map(s => Math.abs(s.gap)));
  const none = stats.filter(s => (s.series || s.snap) && !isNum(s.gap));
  const faster = rows.filter(s => s.gap > 0).length;
  el('mkGapTitle').textContent = rows.length ? `${faster}/${rows.length} line: Yes4All tăng nhanh hơn thị trường` : 'Growth gap theo product line';
  const bar = s => `<div class="mk-gb${s.key === S.line ? ' cur' : ''}" data-line="${esc(s.key)}" role="button" tabindex="0"><span class="nm">${esc(s.name)}</span>
      <span class="tr"><i style="left:0;width:${(Math.abs(s.gap) / mx * 100).toFixed(1)}%;background:${s.gap > 0 ? C.good : C.bad}"></i></span><b class="${sgn(s.gap)}">${pp(s.gap)}</b>
      <small>Yes4All ${pc(s.yGrowth)} · thị trường ${pc(s.growth)}</small></div>`;
  const up = rows.filter(s => s.gap > 0), dn = rows.filter(s => !(s.gap > 0)).reverse();   // worst first
  const half = (cls, t, list, empty) => `<section><h4 class="${cls}">${t}<span>${list.length} line</span></h4><div class="mk-gapl">${list.map(bar).join('') || `<div class="mk-empty">${empty}</div>`}</div></section>`;
  el('mkGap').innerHTML = rows.length
    ? `<div class="mk-gapw"><div class="mk-gaps">${half('up', 'Yes4All tăng nhanh hơn thị trường', up, 'Không line nào.')}${half('dn', 'Yes4All chậm hơn thị trường', dn, 'Không line nào.')}</div></div>`
    : pending('Data unavailable', 'Chưa có product line nào trong phạm vi đủ kỳ so sánh và có Yes4All trong nguồn thị trường.');
  el('mkGapNote').innerHTML = none.length ? `<details class="mk-gapn"><summary>Chưa tính được ${none.length} line</summary><div class="v2-note">${none.map(s => esc(s.name) + (s.snap ? ' (1 kỳ)' : !(s.yPrev > 0) ? ' (Yes4All chưa có doanh thu kỳ so sánh)' : ' (thiếu kỳ so sánh)')).join(' · ')}</div></details>` : '';
}
function drawScore(stats){
  const T = S.score, mut = '<span class="mk-mut">—</span>';
  const cols = [['name', 'Product line'], ['size', 'Market size', 1], ['growth', 'Market growth', 1], ['share', 'Y4A share', 1], ['shareD', 'Share Δ', 1], ['yGrowth', 'Y4A growth', 1], ['gmv', 'GMV nội bộ', 1], ['cm3', 'CM3 %', 1], ['cm3D', 'Δ CM3 %', 1], ['cm3$D', 'Δ CM3 $', 1], ['q', 'Strategy'], ['per', 'Kỳ của nguồn']];
  const qo = Object.keys(QUAD), val = (s, k) => k === 'name' ? s.name : k === 'q' ? (s.q ? qo.indexOf(s.q) : NaN) : k === 'per' ? (s.w && s.series ? s.w.cur[s.w.cur.length - 1] : '') : s[k];
  const rows = stats.slice().sort((a, b) => { const x = val(a, T.k), y = val(b, T.k); if(typeof x === 'string' || typeof y === 'string') return T.d * natCmp(x || '', y || ''); const nx = isNum(x), ny = isNum(y); return nx && ny ? T.d * (x - y) : nx ? -1 : ny ? 1 : (b.gmv || 0) - (a.gmv || 0); });
  const t = el('mkScore');
  t.tHead.innerHTML = '<tr>' + cols.map(([k, n, num]) => `<th data-sort="${esc(k)}"${num ? ' class="num"' : ''}>${n}${T.k === k ? (T.d === 1 ? ' ↑' : ' ↓') : ''}</th>`).join('') + '</tr>';
  const sg = (v, f) => (isNum(v) ? `<span class="${sgn(v)}" style="font-weight:700">${f(v)}</span>` : mut);
  t.tBodies[0].innerHTML = rows.map(s => { const l = s.l;
    const sbar = isNum(s.share) ? `<span class="mk-sb" title="Share ${fP(s.share)}${isNum(s.shareD) ? ' · vạch = ' + cmpL() + ' ' + fP(s.share - s.shareD) : ''}"><i style="width:${Math.min(100, s.share * 100).toFixed(1)}%"></i>${isNum(s.shareD) ? `<u style="left:${Math.min(100, Math.max(0, (s.share - s.shareD) * 100)).toFixed(1)}%"></u>` : ''}</span>` : '';
    const mkt = s.series ? `<td class="num"${s.unitOnly ? ' title="Nguồn của line này tính theo units, không phải $"' : ''}>${fSz(l, s.size)}</td><td class="num">${sg(s.growth, pc)}</td><td class="num" style="white-space:nowrap">${sbar}<b>${isNum(s.share) ? fP(s.share) : '—'}</b></td><td class="num">${sg(s.shareD, pp)}</td><td class="num">${sg(s.yGrowth, pc)}</td>`
      : s.snap ? `<td class="num" title="Đơn vị theo file nghiên cứu">${fN(s.size)}</td><td class="num"><span class="mk-pill pend" title="Nguồn chỉ có 1 kỳ (${esc(l.snapPeriod)})">1 kỳ</span></td><td class="num"><b>${isNum(s.share) ? fP(s.share) : '—'}</b></td><td class="num">${mut}</td><td class="num">${mut}</td>`
      : `<td class="pend" colspan="5">${l.kind === 'tables' ? 'Chỉ có bảng đối thủ, chưa có số bán · pending data integration' : 'Chưa có market data · pending data integration'}</td>`;
    const why = whyNoCm3(s);
    const cm = isNum(s.gmv) && !why ? `<td class="num">${f$(s.gmv)}</td><td class="num"${s.cm3Cov < .8 ? ` title="CM3 tính trên ${fP(s.cm3Cov, 0)} GMV (SKU có cost stack)"` : ''}><b>${fP(s.cm3)}</b>${s.cm3Cov < .8 ? '<sup class="mk-warn">*</sup>' : ''}</td><td class="num">${sg(s.cm3D, pp)}</td><td class="num">${sg(s.cm3$D, usd)}</td>`
      : isNum(s.gmv) ? `<td class="num">${f$(s.gmv)}</td><td class="pend" colspan="3">${why}</td>` : `<td class="pend" colspan="4">${why || 'Sales nội bộ chưa phủ kỳ của nguồn'}</td>`;
    const q = s.q ? `<span class="mk-q" style="background:${QUAD[s.q].bg};color:${QUAD[s.q].col}" title="${esc(QUAD[s.q].desc)}">${QUAD[s.q].label}</span>` : `<span class="mk-mut" title="Cần cả Share Δ và Δ CM3 %">—</span>`;
    return `<tr class="clickable${s.key === S.line ? ' cur' : ''}" data-line="${esc(s.key)}"><td><b>${esc(s.name)}</b>${l.src === 'h10' ? ` <span class="mk-pill end" title="${esc(H10_SRC + (l.dupOf ? ` Cùng đối thủ với ${l.dupOf}: không cộng vào tổng portfolio.` : ''))}">Helium 10${l.dupOf ? ' · trùng' : ''}</span>` : ''}${l.src === 'keepa' ? ` <span class="mk-pill pend" title="${esc(KEEPA_SRC + (l.kx.dupOf ? ` Cùng đối thủ với ${l.kx.dupOf}: không cộng vào tổng portfolio.` : ''))}">Keepa${l.kx.dupOf ? ' · trùng' : ''}</span>` : ''} <small style="color:var(--muted)">${s.skus ? s.skus + ' SKU' + (l.pic ? ' · ' + esc(l.pic) : '') : 'không có SKU của team'}</small></td>${mkt}${cm}<td>${q}</td>
      <td style="color:var(--muted);font-size:11.5px">${s.series ? esc(winLabel(s.w.cur)) : s.snap ? esc(l.snapPeriod) : s.iw && isNum(s.gmv) ? esc(winLabel(s.iw.cur)) + ' (nội bộ)' : '—'}</td></tr>`; }).join('')
    || `<tr><td colspan="${cols.length}" class="v2-note" style="text-align:center;padding:18px">Không có product line nào trong phạm vi PIC / Main PL này.</td></tr>`;
  const cov = stats.filter(s => s.series || s.snap).length;
  // show 5 rows, the rest scroll under the sticky header
  const st = el('mkScore'), five = [...st.tBodies[0].rows].slice(0, SCORE_ROWS).reduce((a, r) => a + r.offsetHeight, 0);
  if(five) el('mkScoreWrap').style.maxHeight = (st.tHead.offsetHeight + five + 1) + 'px';
  el('mkScoreTitle').textContent = `Portfolio scorecard: ${stats.length} product line, ${cov} có market data`;
  setInfo('mkScoreSub', `Market size, growth, share: Helium 10, hoặc ước tính Keepa ở line gắn nhãn Keepa (market size là ngưỡng dưới). GMV, CM3: sales nội bộ của SKU Yes4All cùng các tháng. Strategy = Share Δ × Δ CM3 %.${stats.some(s => s.cm3Cov < .8) ? ' <b>*</b> CM3 chỉ tính trên SKU có cost stack.' : ''}`, true);
}

// ---- deep dive of one product line
function scopedSkus(l){ const by = new Map((l.items || []).filter(it => it.sku).map(it => [it.sku, it])); return y4Skus(l).filter(r => { const it = by.get(r.sku); return !it || matches(l, it); }); }
function drawLKpis(l){
  const h = H(), s = lineStats(l, filteredMonthly(l), scopedSkus(l)), off = (k, why) => tile(k, 'Data unavailable', why, true), t = [];
  const noCmp = 'Chưa đủ dữ liệu kỳ so sánh', per = s.series ? winLabel(s.w.cur) : '';
  if(s.series){
    t.push(tile('Market share', isNum(s.share) ? fP(s.share) : '—', `<span>${s.rank ? 'hạng #' + s.rank + '/' + s.brands + ' brand · ' : 'Yes4All chưa có doanh thu · '}${esc(per)}</span>`));
    t.push(isNum(s.shareD) ? tile('Share change', `<span class="${sgn(s.shareD)}">${pp(s.shareD)}</span>`, `<span>${fP(s.share - s.shareD)} → ${fP(s.share)} · so với ${cmpL()}</span>`) : off('Share change', noCmp));
    t.push(isNum(s.growth) ? tile('Market growth', `<span class="${sgn(s.growth)}">${pc(s.growth)}</span>`, `<span>${fSz(l, s.prevSize)} → ${fSz(l, s.size)}</span>`) : off('Market growth', noCmp));
    t.push(isNum(s.yGrowth) ? tile('Y4A growth', `<span class="${sgn(s.yGrowth)}">${pc(s.yGrowth)}</span>`, `<span>${isNum(s.gap) ? 'gap ' + pp(s.gap) + ' so với thị trường' : fSz(l, s.yRev)}</span>`) : off('Y4A growth', s.yRev > 0 ? noCmp : 'Yes4All chưa có doanh thu trong file'));
  } else if(s.snap){
    t.push(tile('Market share', isNum(s.share) ? fP(s.share) : '—', `<span>theo file · ${esc(l.snapPeriod)}</span>`));
    ['Share change', 'Market growth', 'Y4A growth'].forEach(k => t.push(off(k, 'Nguồn chỉ có 1 kỳ, chưa có chuỗi thời gian')));
  } else ['Market share', 'Share change', 'Market growth', 'Y4A growth'].forEach(k => t.push(off(k, 'Chưa có market data · pending data integration')));
  const why = whyNoCm3(s);
  t.push(isNum(s.cm3) && !why ? tile('CM3 % (Y4A)', fP(s.cm3), `${isNum(s.cm3D) ? h.deltaHtml(s.cm3, s.cm3P, false, true) : ''}<span>CM3 ${f$(s.cm3$)} / GMV ${f$(s.gmv)} · ${s.skus} SKU${s.cm3Cov < .8 ? ' · phủ ' + fP(s.cm3Cov, 0) + ' GMV' : ''}</span>`) : off('CM3 % (Y4A)', why || 'Sales nội bộ chưa phủ kỳ của nguồn'));
  t.push(isNum(s.pidx) ? tile('Price index', Math.round(s.pidx), `<span>${s.pidx > 103 ? 'Yes4All bán cao hơn mặt bằng' : s.pidx < 97 ? 'Yes4All bán thấp hơn mặt bằng' : 'ngang mặt bằng'} · ASP ÷ ASP thị trường</span>`) : off('Price index', l.unitOnly ? 'Nguồn chỉ có units theo brand, không có giá' : l.hasUnits ? 'Không có units Yes4All trong phạm vi lọc' : 'Nguồn không có units theo brand'));
  el('mkLKpis').innerHTML = t.join('');
  // the finding of the line in one paragraph, and the brand share bar
  const R = [], fv = v => fSz(l, v);
  let by = s.by || null, prevY = NaN;
  if(s.series){
    R.push(`Thị trường ${fv(s.size)} trong ${esc(per)}${isNum(s.growth) ? `, ${moveTxt(s.growth)} so với ${cmpL()}` : ''}.`);
    R.push(s.yRev > 0 ? `Yes4All chiếm <b>${fP(s.share)}</b>, hạng #${s.rank}/${s.brands} brand${isNum(s.shareD) ? `, share ${moveTxt(s.shareD, true)}` : ''}${isNum(s.gap) ? `; doanh thu Yes4All ${moveTxt(s.yGrowth)}, ${s.gap >= 0 ? 'nhanh' : 'chậm'} hơn thị trường ${Math.abs(s.gap * 100).toFixed(1)}pp` : ''}.` : 'Yes4All chưa có doanh thu trong file nghiên cứu ở kỳ này.');
    if(s.byPrev && s.byPrev.size){ const tp = sum([...s.byPrev.values()]); prevY = tp ? (s.byPrev.get('Yes4All') || 0) / tp : NaN; }
  } else if(s.snap){
    R.push(`Market size ${fN(s.size)} theo file nghiên cứu (${esc(l.snapPeriod || '1 kỳ')}), Yes4All chiếm <b>${fP(s.share)}</b>.`);
    by = new Map(); l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)).forEach(r => { const b = brandName(r.brand); by.set(b, (by.get(b) || 0) + (+r.value || 0)); });
  } else R.push(l.kind === 'tables' ? 'Chưa có số bán Helium 10 cho các ASIN của line này.' : 'Line này chưa có danh sách ASIN thị trường. GMV và CM3 nội bộ vẫn tính được.');
  if(isNum(s.cm3) && !why) R.push(`CM3 của SKU Yes4All ${fP(s.cm3)}${isNum(s.cm3D) ? `, ${moveTxt(s.cm3D, true)}` : ''}${s.q ? ` · <span class="mk-q" style="background:${QUAD[s.q].bg};color:${QUAD[s.q].col}" title="${esc(QUAD[s.q].desc)}">${QUAD[s.q].label}</span>` : ''}.`);
  el('mkDeepRead').innerHTML = R.join(' ');
  el('mkLShare').innerHTML = by ? shareBar(l, by, prevY, s.snap ? fN : fv) : '';
  return s;
}
// sales of one ASIN by month: the weeks of the research file, or the Keepa estimate of a Keepa line; null = none
function itemMonths(l, it){
  if(l.src === 'keepa') return l.kx.asins.has(it.asin) ? (D.kx.monthly.get(it.asin) || []).filter(r => r.rev > 0).map(r => ({m:r.month, rev:r.rev, u:r.units})) : null;
  if(!it.wk) return null;
  const out = []; it.wk.forEach((o, wk) => { if(o.p > 0) wkM(wk, o).forEach(([m, f]) => out.push({m, rev:o.p * o.u * f, u:o.u * f})); }); return out;
}
function mixDims(l){
  const a = [];
  if((l.kind === 'asin' || l.src === 'keepa') && l.items){ specDims(l).forEach(d => a.push(d)); if(l.items.some(it => it.parent)) a.push(listingDim(l)); }
  if(l.months.length) a.push({key:'mkt:Brand', label:'Brand', brand:true});
  if(l.vr.length) a.push({key:'vr', label:'Variation (theo file)', vr:true});
  return a;
}
function drawMix(l){
  const dims = mixDims(l), n = periodN('managerial'), M = S.mix, t = el('mkMix'), mut = '<span class="mk-mut">—</span>', fx = fixedM('managerial');
  if(!dims.some(d => d.key === M.dim)) M.dim = dims.length ? dims[0].key : null;
  el('mkMixDim').innerHTML = dims.map(d => `<option value="${esc(d.key)}"${d.key === M.dim ? ' selected' : ''}>${esc(d.label)}</option>`).join('');
  el('mkMixDim').disabled = dims.length < 2;
  const d = dims.find(x => x.key === M.dim);
  if(!d){ el('mkMixTitle').textContent = 'Market mix'; el('mkMixMetricW').innerHTML = ''; el('mkMixSub').innerHTML = ''; t.tHead.innerHTML = ''; t.tBodies[0].innerHTML = `<tr><td style="white-space:normal;padding:10px">${pending('Pending data integration', 'Product line này chưa có số bán theo spec hay brand. Khi có số bán Helium 10 của các ASIN, bảng này tự hiện.')}</td></tr>`; return; }
  const w = windowOf(l.months, n, S.cmp, fx), units = !d.vr && l.hasUnits && (M.metric === 'units' || !!l.unitOnly);
  el('mkMixMetricW').innerHTML = seg('mkMixMetric', [['rev', 'Revenue', !!l.unitOnly && !d.vr, 'Nguồn của line này chỉ có units theo brand'], ['units', 'Units', d.vr || !l.hasUnits, 'Nguồn không có units']], units ? 'units' : 'rev');
  let rows = [], T = 0, Y = 0, TP = 0, click = false, sub = '';
  if(d.vr){
    const rev = l.vr.filter(r => r.metric === 'revenue' && !isPlan(r.brand)), pr = l.vr.filter(r => r.metric === 'price' && !isPlan(r.brand)), bs = selOf(l)['mkt:Brand'], on = r => !bs || !bs.size || bs.has(brandName(r.brand));
    [...new Set(rev.map(r => r.variation))].forEach(v => { const rs = rev.filter(r => r.variation === v && on(r)), ps = pr.filter(r => r.variation === v && on(r));
      rows.push({v, val:sum(rs, r => +r.value || 0), y:sum(rs.filter(r => isY4A(r.brand)), r => +r.value || 0), asins:NaN, n:new Set(rs.filter(r => +r.value > 0).map(r => brandName(r.brand))).size, asp:median(ps.map(r => +r.value)), yAsp:median(ps.filter(r => isY4A(r.brand)).map(r => +r.value)), prev:NaN}); });
    sub = `Market size theo variation của ${l.snapPeriod || '1 kỳ'}, đơn vị theo file nghiên cứu. Giá = trung vị giá các brand.`;
  } else if(d.brand){
    const cur = new Set(w.cur), prev = w.prevOK ? new Set(w.prev) : null, g = new Map(); click = true;
    filteredMonthly(l).forEach(r => { const e = g.get(r.brand) || {v:r.brand, rev:0, u:0, prev:0}; if(cur.has(r.month)){ e.rev += r.rev; if(isNum(r.units)) e.u += r.units; } else if(prev && prev.has(r.month)) e.prev += units ? (isNum(r.units) ? r.units : 0) : r.rev; g.set(r.brand, e); });
    const cnt = b => (l.items ? visible(l).filter(it => it.brand === b).length : NaN);
    rows = [...g.values()].filter(e => e.rev > 0 || e.prev > 0).map(e => ({v:e.v, val: units ? e.u : e.rev, y: e.v === 'Yes4All' ? (units ? e.u : e.rev) : 0, asins:cnt(e.v), asp: e.u && !l.unitOnly ? e.rev / e.u : NaN, prev: prev ? e.prev : NaN, brandRow:true}));
    sub = `${units ? 'Units' : 'Doanh thu'} theo brand, ${w.curOK ? winLabel(w.cur) : ''}. Bấm một brand để lọc deep dive.`;
  } else {
    const cur = new Set(w.cur), prev = w.prevOK ? new Set(w.prev) : null, g = new Map(); click = d.key !== 'lst:Listing' || true;
    visible(l).forEach(it => { const ms = itemMonths(l, it); if(!ms) return; const a = {rev:0, u:0}, b = {rev:0, u:0};
      ms.forEach(o => { const x = cur.has(o.m) ? a : prev && prev.has(o.m) ? b : null; if(x){ x.rev += o.rev; x.u += o.u; } });
      let vals = d.get(it); vals = Array.isArray(vals) ? (vals.length ? vals : [UNM]) : [vals];
      vals.forEach(v => { const e = g.get(v) || {v, rev:0, u:0, prev:0, asins:0, y:0, yu:0, yr:0}; e.rev += a.rev; e.u += a.u; e.prev += units ? b.u : b.rev; e.asins++; if(it.y4a){ e.y += units ? a.u : a.rev; e.yu += a.u; e.yr += a.rev; } g.set(v, e); });
      T += units ? a.u : a.rev; TP += units ? b.u : b.rev; if(it.y4a) Y += units ? a.u : a.rev; });
    const order = d.values();
    rows = [...g.values()].map(e => ({v:e.v, val: units ? e.u : e.rev, y:e.y, asins:e.asins, asp: e.u ? e.rev / e.u : NaN, yAsp: e.yu ? e.yr / e.yu : NaN, prev: prev ? e.prev : NaN}))
      .sort((a, b) => (a.v === UNM) - (b.v === UNM) || (order.indexOf(a.v) < 0) - (order.indexOf(b.v) < 0) || order.indexOf(a.v) - order.indexOf(b.v));
    sub = `${units ? 'Units' : 'Doanh thu'} theo ${d.label}, ${w.curOK ? winLabel(w.cur) : ''}, sau bộ lọc product line. Bấm một dòng để lọc deep dive.${d.type === 'multi' ? ' Spec nhiều giá trị: một ASIN tính ở mọi giá trị của nó.' : ''}`;
  }
  if(d.vr || d.brand){ T = sum(rows, r => r.val); Y = sum(rows, r => r.y); TP = sum(rows, r => (isNum(r.prev) ? r.prev : 0)); }
  if(d.brand) rows.sort((a, b) => (b.v === 'Yes4All') - (a.v === 'Yes4All') || b.val - a.val);
  const S0 = T ? Y / T : 0, mx = Math.max(1, ...rows.map(r => r.val)), fv = v => (units || d.vr ? fN(v) : f$(v)), set = selOf(l)[d.key] || new Set(), hasPrev = rows.some(r => isNum(r.prev) && r.prev > 0);
  const signal = r => {
    if(r.v === UNM) return `<button type="button" class="mk-link warn" data-act="classify-missing">Gắn spec</button>`;
    const sh = T ? r.val / T : 0;
    if(r.brandRow){ if(r.v === 'Yes4All') return '<span class="badge" style="background:#FFF0E2;color:#B84E00">Yes4All</span>'; const dS = TP && isNum(r.prev) ? sh - r.prev / TP : NaN; return !isNum(dS) ? mut : dS >= .01 ? `<span class="badge red">Tăng share ${pp(dS)}</span>` : dS <= -.01 ? `<span class="badge gray">Giảm share ${pp(dS)}</span>` : '<span class="badge gray">Giữ share</span>'; }
    if(!r.y) return sh >= .1 ? '<span class="badge amber" title="Nhóm từ 10% thị trường mà Yes4All chưa có sản phẩm">Gap · chưa có Y4A</span>' : '<span class="badge gray">Chưa có Y4A</span>';
    const ys = r.val ? r.y / r.val : 0;
    return ys < S0 * .5 ? '<span class="badge red" title="Share Yes4All ở nhóm này dưới một nửa share chung">Under-index</span>' : ys > S0 * 1.5 ? '<span class="badge green" title="Share Yes4All ở nhóm này trên 1.5 lần share chung">Strong</span>' : '<span class="badge gray">In line</span>';
  };
  // compact columns: the share of the market sits next to the size, the ASIN / brand count next to the name,
  // and Yes4All's size and share of the group in one cell (its ASP in the tooltip)
  const cntL = d.vr ? 'brand' : 'ASIN';
  t.tHead.innerHTML = `<tr><th>${esc(d.brand ? 'Brand' : d.vr ? 'Variation' : d.label)}</th><th title="% = phần của nhóm trong tổng đang hiện.">Thị trường · %</th>${hasPrev ? `<th class="num" title="So với ${cmpL()}">Tăng trưởng</th>` : ''}<th class="num" title="${d.vr ? 'Trung vị giá các brand' : 'Doanh thu ÷ units'}">${d.vr ? 'Giá' : 'ASP'}</th>${d.brand ? '' : '<th class="num" title="Yes4All trong nhóm: doanh thu (hoặc units) và share">Yes4All · share</th>'}<th>Tín hiệu</th></tr>`;
  t.tBodies[0].innerHTML = rows.map(r => { const g = isNum(r.prev) && r.prev > 0 ? r.val / r.prev - 1 : NaN, col = d.brand ? colorOf(l, r.v) : '#C9D3E0', cnt = d.vr ? r.n : r.asins;
    return `<tr class="${click && r.v !== UNM ? 'clickable' : ''}${set.has(r.v) ? ' sel' : ''}"${click && r.v !== UNM ? ` data-mixv="${esc(JSON.stringify([d.key, r.v]))}"` : ''}>
      <td><b${r.v === UNM ? ' class="mk-warn"' : ''}>${esc(r.v)}</b>${isNum(cnt) ? `<small>${cnt} ${cntL}</small>` : ''}</td>
      <td><div class="mk-mixbar"><span style="width:${Math.max(2, r.val / mx * 72).toFixed(0)}px;background:${d.brand && r.v !== 'Yes4All' ? col : '#C9D3E0'}"><i style="width:${r.val ? (r.y / r.val * 100).toFixed(1) : 0}%"></i></span><b style="font-variant-numeric:tabular-nums">${fv(r.val)}</b><small>${T ? fP(r.val / T) : ''}</small></div></td>
      ${hasPrev ? `<td class="num">${isNum(g) ? `<span class="${sgn(g)}">${pc(g)}</span>` : mut}</td>` : ''}
      <td class="num">${isNum(r.asp) ? f$2(r.asp) : mut}</td>
      ${d.brand ? '' : `<td class="num"${isNum(r.yAsp) ? ` title="ASP Yes4All ${f$2(r.yAsp)}"` : ''}>${r.y ? `<span class="mk-y4a" style="font-weight:700">${fv(r.y)}</span><small>${r.val ? fP(r.y / r.val) : ''}</small>` : mut}</td>`}<td>${signal(r)}</td></tr>`; }).join('')
    || `<tr><td colspan="6" class="v2-note" style="text-align:center;padding:18px">Không có số bán nào khớp bộ lọc trong kỳ này.</td></tr>`;
  const topR = rows.filter(r => r.v !== UNM).sort((a, b) => b.val - a.val)[0], gaps = d.brand ? 0 : rows.filter(r => r.v !== UNM && !r.y && T && r.val / T >= .1).length;
  el('mkMixTitle').textContent = topR && T ? `${d.brand ? 'Brand' : d.vr ? 'Variation' : d.label} lớn nhất: ${topR.v}, ${fP(topR.val / T)} ${units ? 'units' : d.vr ? 'market size' : 'doanh thu'}${gaps ? ` · ${gaps} nhóm từ 10% chưa có Yes4All` : ''}` : 'Market mix';
  setInfo('mkMixSub', sub + ' Thanh = quy mô nhóm, phần cam = Yes4All.' + (d.brand || d.vr ? '' : ` Share chung của Yes4All trong phạm vi: ${fP(S0)}.`));
}
// ---- competitive landscape
// Axis of a positive measure. Linear while the values stay within about one order of magnitude; beyond that a log
// scale with 1-2-5 ticks (Plotly's automatic log ticks print every digit and pile up on a short axis).
function scaleAxis(vals, o){
  const h = H(), v = vals.filter(x => isNum(x) && x > 0), ttl = s => ({text:s, font:{size:11, color:C.muted}});
  if(!v.length) return {log:false, range:[0, 1], ax:h.ax({range:[0, 1], showticklabels:false, title:ttl(o.title)})};
  const lo = Math.min(...v), hi = Math.max(...v);
  if(!o.canLog || hi / lo < 12){
    const pad = (o.zero ? hi : (hi - lo) || hi * .25) * .16, range = [o.zero ? 0 : Math.max(0, lo - pad), hi + pad];
    return {log:false, range, ax:h.ax({range, nticks:7, tickprefix:o.prefix || '', tickformat:o.tickformat || '', title:ttl(o.title)})};
  }
  const r0 = Math.log10(lo / 1.7), r1 = Math.log10(hi * 1.7), ticks = [];
  for(let e = Math.floor(r0); e <= Math.ceil(r1); e++) [1, 2, 5].forEach(m => { const x = m * Math.pow(10, e), lx = Math.log10(x); if(lx >= r0 && lx <= r1) ticks.push(x); });
  const tx = x => (o.prefix || '') + (x >= 1000 ? +(x / 1000).toPrecision(2) + 'K' : String(+x.toPrecision(2)));
  return {log:true, range:[r0, r1], ax:h.ax({type:'log', range:[r0, r1], tickmode:'array', tickvals:ticks, ticktext:ticks.map(tx), title:ttl(o.title + ' · thang log')})};
}
// Direct labels for a handful of marks: per mark, the side where the label collides least with other marks and labels.
function placeLabels(lab, marks, W, Hh){
  const cand = [['middle right', 1, 0], ['middle left', -1, 0], ['top center', 0, -1], ['bottom center', 0, 1]], boxes = [];
  const hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  return lab.map(p => {
    const w = p.text.length * 6.1 + 8, hh = 15; let best = null;
    cand.forEach(([pos, dx, dy], i) => {
      const cx = p.px + dx * (p.r + 3 + w / 2), cy = p.py + dy * (p.r + 3 + hh / 2), b = {x0:cx - w / 2, x1:cx + w / 2, y0:cy - hh / 2, y1:cy + hh / 2};
      let cost = i * .1;
      if(b.x0 < 0 || b.x1 > W) cost += 6; if(b.y0 < 0 || b.y1 > Hh) cost += 4;
      boxes.forEach(o => { if(hit(b, o)) cost += 3; });
      marks.forEach(q => { if(q !== p.mark && hit(b, {x0:q.px - q.r, x1:q.px + q.r, y0:q.py - q.r, y1:q.py + q.r})) cost += 2; });
      if(!best || cost < best.cost) best = {pos, b, cost};
    });
    boxes.push(best.b); return best.pos;
  });
}
// One point per ASIN (weekly source: mean weekly price and units) or per brand (brand-monthly source: revenue ÷ units, units per month)
function landPoints(l, months){
  const set = new Set(months);
  if(l.kind === 'asin') return visible(l).map(it => {
    if(!it.wk) return null; let p = 0, u = 0, rev = 0, k = 0;
    it.wk.forEach((o, wk) => { if(!(o.p > 0)) return; wkM(wk, o).forEach(([m, f]) => { if(!set.has(m)) return; p += o.p * f; u += o.u * f; rev += o.p * o.u * f; k += f; }); });
    return k && u > 0 ? {id:it.asin, tag:it.sku || '', brand:it.brand, y4a:it.y4a, title:it.title || '', price:p / k, units:u / k, rev:rev / k} : null; }).filter(Boolean);
  const g = new Map();
  filteredMonthly(l).forEach(r => { if(!set.has(r.month) || !isNum(r.units)) return; const e = g.get(r.brand) || {rev:0, u:0}; e.rev += r.rev; e.u += r.units; g.set(r.brand, e); });
  return [...g].filter(([, e]) => e.u > 0 && e.rev > 0).map(([b, e]) => ({id:b, tag:'', brand:b, y4a:b === 'Yes4All', title:'', price:e.rev / e.u, units:e.u / months.length, rev:e.rev / months.length}));
}
const LAND_FIT_MIN = 8;   // a price–sales trend is only drawn and read from at least this many ASINs
// Price vs units of the period. Brand-level sources (a handful of brands) are drawn as a positioning map with direct labels
// and the move since the comparison period, and never get a regression; ASIN-level sources get the trend when there are enough ASINs.
function drawLand(l){
  const h = H(), host = el('mkLand'), n = periodN('managerial'), w = windowOf(l.months, n, S.cmp, fixedM('managerial'));
  const canPts = (l.kind === 'asin' && l.items) || ((l.kind === 'brand' || l.src === 'keepa') && l.hasUnits && !l.unitOnly), canLad = l.vr.some(r => r.metric === 'price');
  let mode = S.land; if(mode === 'scatter' && !canPts) mode = 'ladder'; if(mode === 'ladder' && !canLad) mode = canPts ? 'scatter' : null;
  el('mkLandModeW').innerHTML = canPts && canLad ? seg('mkLandMode', [['scatter', 'Giá × số bán'], ['ladder', 'Price ladder']], mode) : '';
  l._elast = NaN; l._elastN = 0;
  if(!mode){
    try { Plotly.purge(host); } catch(e){}
    host.innerHTML = pending('Pending data integration', l.kind === 'internal' ? 'Product line này chưa có danh sách ASIN thị trường. Cần giá và số bán của ASIN đối thủ để vẽ tương quan giá × số bán.' : l.unitOnly ? 'File của line này chỉ có units theo brand, không có giá, nên chưa vẽ được giá × số bán.' : 'Nguồn của line này không có giá kèm units theo ASIN hay brand, cũng không có bảng giá theo variation.');
    el('mkLandLg').innerHTML = ''; el('mkLandRead').innerHTML = ''; el('mkLandRead').hidden = true; el('mkLandSub').innerHTML = ''; return;
  }
  if(host.querySelector('.mk-pending')) host.innerHTML = '';
  el('mkLandRead').hidden = false;
  const focus = S.focusBrand, dim = b => (focus && focus !== b ? .15 : b === 'Yes4All' ? .95 : .78);
  if(mode === 'ladder'){
    const L = ladderPlot(l, host, focus);
    el('mkLandTitle').textContent = 'Price ladder · competitive landscape';
    el('mkLandLg').innerHTML = L.brands.map(b => `<button type="button" class="mk-lg${focus && focus !== b ? ' off' : ''}" data-brand="${esc(b)}" style="border-left-color:${isPlan(b) ? C.y4a : colorOf(l, b)};text-decoration:none">${esc(b)}</button>`).join('');
    setInfo('mkLandSub', L.sub); el('mkLandRead').innerHTML = L.read;
    return;
  }
  el('mkLandTitle').textContent = 'Giá vs số bán · competitive landscape';
  const byBrand = l.kind !== 'asin', who = byBrand ? 'brand' : 'ASIN', per = byBrand ? 'tháng' : 'tuần', perL = w && w.curOK ? winLabel(w.cur) : 'kỳ';
  const pts = w ? landPoints(l, w.cur) : [], prevBy = byBrand && w && w.prevOK ? new Map(landPoints(l, w.prev).map(p => [p.id, p])) : new Map();
  const totRev = sum(pts, p => p.rev), totU = sum(pts, p => p.units), avgP = totU ? totRev / totU : NaN;
  pts.forEach(p => { p.share = totRev ? p.rev / totRev : 0; p.prev = prevBy.get(p.id) || null; });
  const M = {l:58, r:18, t:24, b:44}, HT = 350, W = Math.max(240, (host.clientWidth || 640) - M.l - M.r), Hh = HT - M.t - M.b;
  const rad = p => (byBrand ? 7 + 20 * Math.sqrt(p.share) : p.y4a ? 6 : 4.5);
  const X = scaleAxis(pts.flatMap(p => [p.price, p.prev ? p.prev.price : NaN]).concat(avgP), {prefix:'$', title:'Giá bình quân'});
  const Y = scaleAxis(pts.flatMap(p => [p.units, p.prev ? p.prev.units : NaN]), {canLog:true, zero:true, tickformat:'~s', title:`Units / ${per}`});
  const yv = v => (Y.log ? Math.log10(v) : v), px = v => (v - X.range[0]) / (X.range[1] - X.range[0]) * W, py = v => (1 - (yv(v) - Y.range[0]) / (Y.range[1] - Y.range[0])) * Hh;
  pts.forEach(p => { p.px = px(p.price); p.py = py(p.units); p.r = rad(p);
    p.moved = !!p.prev && Math.hypot(p.px - px(p.prev.price), p.py - py(p.prev.units)) > p.r + 12; });
  // direct labels: every mark while there are few, else the Yes4All ASINs and the 3 best-selling competitors
  const lab = (pts.length <= 12 ? pts.slice() : [...pts.filter(p => p.y4a), ...pts.filter(p => !p.y4a).sort((a, b) => b.units - a.units).slice(0, 3)]).sort((a, b) => (b.y4a - a.y4a) || b.rev - a.rev);
  const txt = p => (byBrand ? `${p.brand} ${fP(p.share)}` : p.tag || p.brand);
  // labels also keep clear of the arrows: the ring of the comparison period and two points along each arrow count as marks
  const obst = pts.concat(pts.filter(p => p.moved).flatMap(p => { const x0 = px(p.prev.price), y0 = py(p.prev.units); return [0, .33, .66].map(t => ({px:x0 + (p.px - x0) * t, py:y0 + (p.py - y0) * t, r:6})); }));
  placeLabels(lab.map(p => ({px:p.px, py:p.py, r:p.r, text:txt(p), mark:p})), obst, W, Hh).forEach((pos, i) => { lab[i].label = txt(lab[i]); lab[i].pos = pos; });
  // trend between ASINs (constant elasticity, fitted in logs)
  const lx = pts.map(p => Math.log(p.price)), ly = pts.map(p => Math.log(p.units));
  const fit = !byBrand && pts.length >= LAND_FIT_MIN && new Set(pts.map(p => p.price.toFixed(2))).size >= 5 ? h.ols(lx, ly) : null;
  const rr = fit ? h.pearson(lx, ly) : NaN, r2 = isNum(rr) ? rr * rr : NaN, sound = !!fit && isNum(fit.b) && fit.b < 0 && r2 >= .1;
  if(sound){ l._elast = fit.b; l._elastN = pts.length; }
  const brands = brandsOf(l).filter(b => pts.some(p => p.brand === b)), moved = pts.filter(p => p.moved), data = [];
  // ASIN view: Yes4All + the LAND_TOP best-selling competitor brands keep their colour and chip; the rest share one grey chip
  const nA = b => pts.filter(p => p.brand === b).length, uB = b => sum(pts.filter(p => p.brand === b), p => p.units);
  const keep = new Set(byBrand ? brands : [...brands.filter(b => b === 'Yes4All'), ...brands.filter(b => b !== 'Yes4All').sort((x, y) => uB(y) - uB(x)).slice(0, LAND_TOP)]);
  let restB = brands.filter(b => !keep.has(b)); if(restB.length === 1){ keep.add(restB[0]); restB = []; }   // folding one brand saves nothing
  const grp = b => (keep.has(b) ? b : OTHER_LG), colB = b => (keep.has(b) ? colorOf(l, b) : C.other), dimB = b => (focus && focus !== grp(b) ? .15 : b === 'Yes4All' ? .95 : .78);
  if(moved.length) data.push({type:'scatter', mode:'markers', x:moved.map(p => p.prev.price), y:moved.map(p => p.prev.units), cliponaxis:false, hoverinfo:'skip',
    marker:{size:7, color:'#fff', opacity:moved.map(p => (focus && focus !== grp(p.brand) ? .2 : 1)), line:{width:1.5, color:moved.map(p => colB(p.brand))}}});
  brands.forEach(b => { const ps = pts.filter(p => p.brand === b);
    data.push({type:'scatter', mode:'markers+text', name:b, x:ps.map(p => p.price), y:ps.map(p => p.units), opacity:dimB(b), cliponaxis:false,
      marker:{size:ps.map(p => 2 * p.r), color:colB(b), line:{width:1.4, color:'#fff'}},
      text:ps.map(p => (p.label ? (p.y4a ? `<b>${esc(p.label)}</b>` : esc(p.label)) : '')), textposition:ps.map(p => p.pos || 'top center'), textfont:{size:11, color: b === 'Yes4All' ? C.y4a : C.ink},
      customdata:ps.map(p => (byBrand ? [p.rev, p.share, p.prev ? `<br>${w.prevOK ? winLabel(w.prev) : 'Kỳ trước'}: ${f$2(p.prev.price)} · ${fN(p.prev.units)} units / tháng` : ''] : [p.id + (p.tag ? ' · ' + p.tag : ''), esc(p.title.slice(0, 60))])),
      hovertemplate: byBrand ? `<b>${esc(b)}</b><br>Giá %{x:$.2f} · %{y:,.0f} units / tháng<br>Doanh thu %{customdata[0]:$,.0f} / tháng · share %{customdata[1]:.1%}%{customdata[2]}<extra></extra>`
        : `<b>${esc(b)}</b> %{customdata[0]}<br>%{customdata[1]}<br>Giá %{x:$.2f} · %{y:,.0f} units / tuần<extra></extra>`}); });
  if(fit && pts.length){ const lo = Math.min(...pts.map(p => p.price)), hi = Math.max(...pts.map(p => p.price)), xs = Array.from({length:24}, (_, i) => lo * Math.pow(hi / lo, i / 23));
    data.push({type:'scatter', mode:'lines', name:'Xu hướng', x:xs, y:xs.map(x => Math.exp(fit.a + fit.b * Math.log(x))), line:{color:C.ink, width:1.3, dash:'dash'}, opacity: sound ? .9 : .35, hoverinfo:'skip'}); }
  const ann = moved.map(p => ({x:p.price, y:yv(p.units), ax:p.prev.price, ay:yv(p.prev.units), xref:'x', yref:'y', axref:'x', ayref:'y', text:'', showarrow:true, arrowhead:2, arrowsize:1.1, arrowwidth:1.5,
    arrowcolor:colB(p.brand), opacity: focus && focus !== grp(p.brand) ? .12 : .65, standoff:p.r + 1, startstandoff:4}));
  if(isNum(avgP) && pts.length > 1) ann.push({x:avgP, xref:'x', y:1, yref:'paper', yanchor:'bottom', text:`Giá TB thị trường ${f$2(avgP)}`, showarrow:false, font:{size:10.5, color:C.muted}});
  if(!pts.length) ann.push({text:'Không có ' + who + ' nào có số bán trong kỳ và bộ lọc này', showarrow:false, xref:'paper', yref:'paper', x:.5, y:.5, font:{size:13, color:C.muted}});
  h.draw(host, data, h.lay({height:HT, showlegend:false, hovermode:'closest', margin:M, xaxis:X.ax, yaxis:Y.ax, annotations:ann,
    shapes: isNum(avgP) && pts.length > 1 ? [{type:'line', xref:'x', yref:'paper', x0:avgP, x1:avgP, y0:0, y1:1, line:{color:'#98A2B3', width:1, dash:'dot'}, layer:'below'}] : []}));
  // legend chips only where marks are not labelled one by one
  const chip = (k, col, name, n, tip) => `<button type="button" class="mk-lg${focus && focus !== k ? ' off' : ''}" data-brand="${esc(k)}" style="border-left-color:${col};text-decoration:none"${tip ? ` title="${esc(tip)}"` : ''}>${esc(name)}<em>${n} ASIN</em></button>`;
  el('mkLandLg').innerHTML = byBrand ? '' : brands.filter(b => keep.has(b)).map(b => chip(b, colorOf(l, b), b, nA(b))).join('') + (restB.length ? chip(OTHER_LG, C.other, `${restB.length} brand khác`, sum(restB, nA), restB.join(', ')) : '');
  setInfo('mkLandSub', byBrand
    ? `Mỗi bong bóng = một brand trong ${perL}: ngang = giá bình quân (doanh thu ÷ units), dọc = units / tháng, kích thước và % = share doanh thu.${moved.length ? ` Mũi tên = dịch từ ${winLabel(w.prev)} (vòng rỗng).` : ''}`
    : `Mỗi chấm = một ASIN: giá Buy Box bình quân và units / tuần trong ${perL}, sau bộ lọc của line.${fit ? ' Đường gạch = xu hướng giá–số bán giữa các ASIN.' : ''} Bấm chú giải để làm nổi brand.`);
  // readout
  const R = [], rankU = pts.slice().sort((a, b) => b.units - a.units), times = x => (x >= 10 ? x.toFixed(0) : x.toFixed(1));
  if(!pts.length) R.push(`Không có ${who} nào có số bán trong kỳ và bộ lọc này.`);
  else if(byBrand){
    const y = pts.find(p => p.y4a);
    if(y){
      const d = isNum(avgP) ? y.price / avgP - 1 : NaN, near = pts.filter(p => !p.y4a).sort((a, b) => Math.abs(Math.log(a.price / y.price)) - Math.abs(Math.log(b.price / y.price)))[0];
      R.push(`<b>Yes4All</b> ${f$2(y.price)}${isNum(d) ? (Math.abs(d) < .02 ? ', ngang giá bình quân thị trường' : `, ${d > 0 ? 'cao hơn' : 'thấp hơn'} giá bình quân thị trường ${Math.abs(d * 100).toFixed(0)}%`) : ''} · ${fN(y.units)} units / tháng, đứng ${rankU.indexOf(y) + 1}/${pts.length} về số bán · share doanh thu ${fP(y.share)}.`);
      if(near){ const k = near.units / y.units, close = Math.abs(near.price / y.price - 1) <= .25;
        R.push(`${close ? 'Brand gần giá nhất' : 'Không brand nào trong file ở tầm giá ±25% của Yes4All; gần nhất'}: <b>${esc(near.brand)}</b> ${f$2(near.price)}, ${fN(near.units)} units / tháng${!close ? '' : k >= 100 ? `, trong khi Yes4All chỉ ${fN(y.units)} units / tháng` : k >= 1.2 ? `, gấp ${times(k)} lần Yes4All` : k <= 1 / 1.2 ? `, bằng ${fP(k, 0)} của Yes4All` : ', tương đương Yes4All'}.`); }
    } else R.push(`Yes4All chưa có số bán trong file ở kỳ này. Giá các brand từ ${f$2(Math.min(...pts.map(p => p.price)))} đến ${f$2(Math.max(...pts.map(p => p.price)))}; bán nhiều nhất là <b>${esc(rankU[0].brand)}</b>: ${fN(rankU[0].units)} units / tháng ở giá ${f$2(rankU[0].price)}.`);
    const mv = pts.filter(p => p.prev).map(p => ({p, dp:p.price / p.prev.price - 1, du:p.units / p.prev.units - 1, abs:Math.abs(p.units - p.prev.units)})).sort((a, b) => b.abs - a.abs).slice(0, 3);
    if(mv.length) R.push(`<b>Thay đổi units lớn nhất so với ${winLabel(w.prev)}:</b> ${mv.map(m => `${esc(m.p.brand)} ${fN(m.p.prev.units)} → ${fN(m.p.units)} units / tháng (${pc(m.du)}), giá ${pc(m.dp)}`).join(' · ')}.`);
  } else if(!fit) R.push(`Chỉ ${pts.length} ASIN có số bán (cần ≥ ${LAND_FIT_MIN} ASIN, ≥ 5 mức giá) nên chưa vẽ xu hướng giá–số bán.`);
  else if(!sound) R.push(`Giá gần như không giải thích được khác biệt số bán giữa ${pts.length} ASIN (hệ số ${fit.b.toFixed(2)}, R² = ${r2.toFixed(2)}), nên không đọc độ co giãn.`);
  else {
    R.push(`<b>Độ co giãn ≈ ${fit.b.toFixed(2)}</b> (n = ${pts.length} ASIN, R² = ${r2.toFixed(2)}): ASIN giá cao hơn 10% thường bán ít hơn khoảng ${((1 - Math.pow(1.1, fit.b)) * 100).toFixed(0)}%. Chỉ là tương quan giữa các ASIN, chưa tách review / ranking / ads.`);
    const res = pts.filter(p => p.y4a).map(p => ({p, r:p.units / Math.exp(fit.a + fit.b * Math.log(p.price)) - 1})).sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, 4);
    if(res.length) R.push(`<b>Yes4All so với ASIN cùng tầm giá:</b> ${res.map(x => `${esc(x.p.tag || x.p.id)} ${f$2(x.p.price)} bán ${x.r >= 0 ? 'nhiều hơn' : 'ít hơn'} <span class="${sgn(x.r)}">${Math.abs(x.r * 100).toFixed(0)}%</span>`).join(' · ')}.`);
  }
  el('mkLandRead').innerHTML = R.join('<br>');
}

// ---- Giá → CM3 calculator (cost stack V9.8 through V3.cm3Calc)
const CALC = {sku:null, k:null, hist:null, a90:null, def:null, opt:NaN, tok:0, mx:null};
const LANE_COL = {DI:'#1F5FBF', DS:'#7C3AED', SPT:'#0F766E'};
const calcSkus = l => scopedSkus(l).filter(r => isNum(r.cm3Base)).sort((a, b) => (b.actualGMV || 0) - (a.actualGMV || 0));
function drawCalc(l){
  const card = el('mkCalcCard'), skus = calcSkus(l), ok = root.V3 && root.V3.cm3Calc;
  const head = ctl => `<div class="mk-head"><div class="mk-tt"><h3>Máy tính giá → CM3</h3><span class="mk-ib">${info('CM3 / unit theo cost stack CM3 by Lane V9.8; số bán ước tính theo độ co giãn giá của chính SKU. Ads % và Promo % mặc định = 90 ngày gần nhất.')}</span></div>${ctl ? '<div class="mk-ctl"><button type="button" class="mk-link" data-act="calcreset">Về mặc định của SKU</button></div>' : ''}</div>`;
  if(!skus.length || !ok){ card.dataset.sig = ''; CALC.tok++; CALC.sku = null; card.innerHTML = head(false) + pending('Data unavailable', l.skus.length ? 'Không SKU nào của line này (sau bộ lọc) có cost stack trong file CM3 V9.8.' : 'Line này không có SKU của team trong dashboard, nên chưa có cost stack để tính CM3.'); return; }
  const sig = l.key + '|' + skus.map(r => r.sku).join(',');
  if(card.dataset.sig !== sig){
    card.dataset.sig = sig;
    card.innerHTML = head(true) + `<div class="mk-cards" id="mkcCards"></div>
      <div class="mk-calc"><div>
        <div class="mk-form">
          <div class="fld wide"><label for="mkcSku">SKU</label><select id="mkcSku">${skus.map(r => `<option value="${esc(r.sku)}">${esc(r.sku)} · ${esc((r.productName || '').slice(0, 70))}</option>`).join('')}</select></div>
          <div class="fld wide"><label for="mkcPrice">Giá bán thử (ASP) $</label><div class="mk-price"><input type="range" id="mkcSlide" step="0.01" aria-label="Giá bán thử"><input type="number" id="mkcPrice" step="0.01" min="0"></div></div>
          <div class="fld"><label for="mkcLane">Lane</label><select id="mkcLane"><option>DI</option><option>DS</option><option>SPT</option></select></div>
          <div class="fld"><label for="mkcAds">Ads % GMV</label><input id="mkcAds" type="number" step="0.1" min="0"></div>
          <div class="fld"><label for="mkcPromo">Promo % GMV</label><input id="mkcPromo" type="number" step="0.1" min="0"></div>
          <div class="fld"><label for="mkcRev">Sell-in / unit $</label><input id="mkcRev" type="number" step="0.01" min="0"></div>
          <div class="fld two"><label for="mkcScale">Sell-in theo giá</label><select id="mkcScale"><option value="1">Tỷ lệ theo giá (đổi list price)</option><option value="0">Giữ nguyên (chỉ giảm giá / deal)</option></select></div>
        </div>
        <div class="mk-cost"><table id="mkcCost"></table></div>
        <div class="wf-note" id="mkcNote" style="margin-top:8px"></div>
      </div><div>
        <div class="mk-bep" id="mkcBep"></div>
        <div id="mkcHist" class="plot" style="min-height:380px"></div>
        <div class="readout" id="mkcRead"></div>
      </div></div>`;
  }
  const want = skus.some(r => r.sku === CALC.sku) ? CALC.sku : skus[0].sku;
  el('mkcSku').value = want;
  if(want !== CALC.sku || !CALC.k) calcLoad(want); else if(!el('mkcPrice').value) calcReset(); else calcCompute();
}
function calcOff(msg){ ['mkcCards', 'mkcBep', 'mkcRead'].forEach(id => { if(el(id)) el(id).innerHTML = ''; }); if(el('mkcCost')) el('mkcCost').innerHTML = ''; if(el('mkcHist')){ try { Plotly.purge(el('mkcHist')); } catch(e){} el('mkcHist').innerHTML = pending('Data unavailable', esc(msg)); } if(el('mkcNote')) el('mkcNote').textContent = ''; }
async function calcLoad(sku){
  const h = H(), tok = ++CALC.tok; CALC.sku = sku; CALC.k = null; CALC.hist = null;
  if(el('mkcNote')) el('mkcNote').textContent = 'Đang tải cost stack và lịch sử giá của ' + sku + '…';
  const mx = CALC.mx = (root.V2.state && root.V2.state.maxDate) || todayISO();
  let res, r90, hist;
  try { [res, r90, hist] = await Promise.all([sb.rpc('cm3_inputs', {p_sku:sku}), h.rpcAll('sales_trend', {p_from:addDaysIso(mx, -89), p_to:mx, p_grain:'month', p_skus:[sku]}), h.rpcAll('sales_trend_by_sku', {p_from:addDaysIso(mx, -728), p_to:mx, p_grain:'week', p_skus:[sku]})]); }
  catch(e){ if(tok === CALC.tok) calcOff('Không tải được dữ liệu của SKU: ' + (e.message || e)); return; }
  if(tok !== CALC.tok || !el('mkcSku')) return;
  if(res.error || !res.data || !res.data.length){ calcOff(res.error && h.missingSchema(res.error) ? 'Cần chạy supabase_schema_v3.sql và 08_cm3_cost_stack.sql.' : 'SKU này chưa có cost stack trong file CM3 V9.8.'); return; }
  const k = res.data[0]; ['fob', 'duty', 'weight_lb', 'cbm', 'asp_canon', 'rev_di', 'rev_ds', 'rev_spt'].forEach(f => { k[f] = +k[f] || 0; });
  const a = r90.reduce((t, r) => ({gmv:t.gmv + (+r.gmv || 0), ads:t.ads + (+r.ads || 0), promo:t.promo + (+r.promo || 0), units:t.units + (+r.units || 0)}), {gmv:0, ads:0, promo:0, units:0});
  CALC.k = k; CALC.hist = hist; CALC.a90 = a;
  CALC.def = {price:+((a.units ? a.gmv / a.units : k.asp_canon) || k.asp_canon || 0).toFixed(2), lane:['DI', 'DS', 'SPT'].includes(k.lane) ? k.lane : 'DI', ads: a.gmv ? (a.ads / a.gmv * 100).toFixed(1) : '7.0', promo: a.gmv ? (a.promo / a.gmv * 100).toFixed(1) : '0.0'};
  if(el('mkcHist').querySelector('.mk-pending')) el('mkcHist').innerHTML = '';
  calcReset();
}
function calcSetRev(){
  const k = CALC.k; if(!k) return; const lane = el('mkcLane').value, base = lane === 'DI' ? k.rev_di : lane === 'DS' ? k.rev_ds : k.rev_spt, price = +el('mkcPrice').value || k.asp_canon;
  el('mkcRev').value = (base * (el('mkcScale').value === '1' && k.asp_canon > 0 ? price / k.asp_canon : 1)).toFixed(2);
}
function calcReset(){
  const d = CALC.def; if(!d || !el('mkcPrice')) return;
  const sl = el('mkcSlide'); sl.min = Math.max(.5, d.price * .4).toFixed(2); sl.max = (d.price * 2.2).toFixed(2); sl.value = d.price;
  el('mkcPrice').value = d.price.toFixed(2); el('mkcLane').value = d.lane; el('mkcAds').value = d.ads; el('mkcPromo').value = d.promo; el('mkcScale').value = '1';
  S.bep = new Set([d.lane]); calcSetRev(); calcCompute();
}
function calcCompute(){
  const h = H(), k = CALC.k, cm3Calc = root.V3.cm3Calc; if(!k || !el('mkcPrice')) return;
  const price = +el('mkcPrice').value || 0, lane = el('mkcLane').value, adsR = (+el('mkcAds').value || 0) / 100, promoR = (+el('mkcPromo').value || 0) / 100, rev = +el('mkcRev').value || 0, scale = el('mkcScale').value === '1';
  const r = cm3Calc(k, lane, price, rev, adsR, promoR), a90 = CALC.a90, p0 = CALC.def.price || price || 1;
  const baseOf = ln => (ln === 'DI' ? k.rev_di : ln === 'DS' ? k.rev_ds : k.rev_spt);
  const revAt = (p, ln) => ln === lane ? (scale && price > 0 ? rev * p / price : rev) : baseOf(ln) * (scale && k.asp_canon > 0 ? p / k.asp_canon : 1);
  const cm3At = (p, ln) => cm3Calc(k, ln, p, revAt(p, ln), adsR, promoR).cm3;
  // break-even price: first sign change of CM3 / unit on a price grid (0.2× → 3× the default price), then bisection
  const bepOf = ln => { if(!(baseOf(ln) > 0)) return NaN; let a = p0 * .2, fa = cm3At(a, ln);
    for(let i = 1; i <= 140; i++){ const b = p0 * (.2 + i * .02), fb = cm3At(b, ln); if((fa < 0) !== (fb < 0)){ let lo = a, hi = b; for(let j = 0; j < 40; j++){ const m = (lo + hi) / 2; if((cm3At(m, ln) < 0) === (fa < 0)) lo = m; else hi = m; } return (lo + hi) / 2; } a = b; fa = fb; }
    return NaN; };
  // demand: log-log fit of the SKU's own complete weeks; an implausible slope falls back to the elasticity of the product line
  const pts = (CALC.hist || []).filter(w => +w.units > 0 && +w.gmv > 0).map(w => ({p:+w.gmv / +w.units, u:+w.units, d:String(w.period).slice(0, 10)})).filter(x => addDaysIso(x.d, 6) <= CALC.mx).sort((a, b) => a.d.localeCompare(b.d));
  const l = lineBy(S.line), okB = b => isNum(b) && b <= -.3 && b >= -8, ps = pts.map(x => x.p);
  let b = NaN, src = '', own = null;
  if(pts.length >= 6){ own = h.ols(pts.map(x => Math.log(x.p)), pts.map(x => Math.log(x.u))); if(okB(own.b) && Math.max(...ps) / Math.min(...ps) >= 1.05){ b = own.b; src = 'sku'; } }
  if(!src && l && okB(l._elast)){ b = l._elast; src = 'line'; }
  const last = pts.slice(-4), u4 = last.length ? sum(last, x => x.u) / last.length : NaN, p4 = last.length ? sum(last, x => x.p * x.u) / sum(last, x => x.u) : NaN;
  const wk = p => (src && u4 > 0 && p4 > 0 && p > 0 ? u4 * Math.pow(p / p4, b) : NaN), est = wk(price), mo = est * 30 / 7;
  let opt = NaN;
  if(src && pts.length){ const lo = Math.min(...ps), hi = Math.max(...ps); let best = 0; for(let i = 0; i <= 240; i++){ const p = lo + (hi - lo) * i / 240, v = wk(p) * cm3At(p, lane); if(v > best){ best = v; opt = p; } } }
  CALC.opt = opt;
  const bep = bepOf(lane), mktUnit = lane === 'SPT' ? 0 : price * (adsR + promoR), na = '<b style="color:#A3ACB8;font-size:13px">Data unavailable</b>';
  el('mkcCards').innerHTML = [
    ['CM3 / unit', `<b class="${r.cm3 < 0 ? 'mk-dn' : ''}">${r.cm3 < 0 ? '−' : ''}${f$2(Math.abs(r.cm3))}</b>`, `${fP(price ? r.cm3 / price : NaN)} giá bán`, 1],
    ['MKT fee / unit', `<b>${f$2(mktUnit)}</b>`, lane === 'SPT' ? 'SPT không tính Ads / Promo' : `Ads ${fP(adsR)} + Promo ${fP(promoR)}`],
    ['Units / tháng (ước tính)', isNum(mo) ? `<b>${fN(mo)}</b>` : na, isNum(mo) ? `mức 4 tuần gần nhất ${fN(u4 * 30 / 7)}` : 'chưa đủ biến động giá để ước tính'],
    ['CM3 / tháng (ước tính)', isNum(mo) ? `<b class="${mo * r.cm3 < 0 ? 'mk-dn' : ''}">${usd(mo * r.cm3).replace('+', '')}</b>` : na, isNum(mo) ? `GMV ≈ ${f$(mo * price)}` : 'cần số bán ước tính'],
    ['Giá hòa vốn · giá tối ưu', `<b>${isNum(bep) ? f$2(bep) : '—'}</b> <b style="color:var(--green)">${isNum(opt) ? '· ' + f$2(opt) : ''}</b>`, isNum(opt) ? `<button type="button" class="mk-link" data-act="optprice">Thử giá tối ưu</button>` : (isNum(bep) ? 'hòa vốn ở lane ' + lane : 'không có điểm hòa vốn trong khoảng giá')],
  ].map(([a, v, d, key]) => `<div${key ? ' class="key"' : ''}><small>${a}</small>${v}<small style="font-weight:400">${d}</small></div>`).join('');
  const L = {fob:'FOB', tariff:'Thuế nhập khẩu', inb:'Inbound logistics', cirro:'Cirro unload', vt:'VT / Co-op', perf:'Performance 0.5%', stor:'Storage', pp:'Pick & pack', promo:'Promo', ads:'Ads', amex:'Amex hoàn ads'};
  const rowsC = [['Doanh thu sell-in', r.revenue], ...Object.entries(r.c).filter(([, v]) => Math.abs(v) > 1e-4).map(([q, v]) => [L[q] || q, v]), ['Chi phí vốn (financing)', r.fin], ['True-up', -r.tu]];
  const money = v => (v < 0 ? '−' : '') + '$' + Math.abs(v).toFixed(2);
  el('mkcCost').innerHTML = '<thead><tr><th>Cost stack / unit · lane ' + lane + '</th><th class="num">$</th><th class="num">% giá bán</th></tr></thead><tbody>' + rowsC.map(([n, v]) => `<tr><td>${n}</td><td class="num" style="color:${v < 0 ? 'var(--red)' : 'var(--ink)'}">${money(v)}</td><td class="num mk-mut">${price ? (v / price * 100).toFixed(1) + '%' : ''}</td></tr>`).join('') +
    `<tr class="tot"><td>CM3 / unit</td><td class="num" style="color:${r.cm3 < 0 ? 'var(--red)' : 'var(--green)'}">${money(r.cm3)}</td><td class="num">${price ? (r.cm3 / price * 100).toFixed(1) + '%' : ''}</td></tr></tbody>`;
  el('mkcNote').innerHTML = `90 ngày gần nhất: ASP ${a90.units ? f$2(a90.gmv / a90.units) : '—'}, ${fN(a90.units)} units, TACOS ${fP(a90.gmv ? a90.ads / a90.gmv : NaN)}, Promo ${fP(a90.gmv ? a90.promo / a90.gmv : NaN)}${a90.gmv ? '' : ' (chưa có sales, Ads % để mặc định 7%)'}`;
  // break-even per lane
  const lanes = ['DI', 'DS', 'SPT'].filter(ln => baseOf(ln) > 0), beps = new Map(lanes.map(ln => [ln, ln === lane ? bep : bepOf(ln)]));
  el('mkcBep').innerHTML = '<span class="v2-note">Giá hòa vốn theo lane:</span>' + lanes.map(ln => `<button type="button" data-bep="${ln}" class="${S.bep && S.bep.has(ln) ? 'on' : ''}" style="--lc:${LANE_COL[ln]}" title="Bấm để hiện / ẩn vạch hòa vốn trên chart">${ln} ${isNum(beps.get(ln)) ? f$2(beps.get(ln)) : '—'}</button>`).join('');
  // weekly price × units history with the price lines
  const now = Date.parse(CALC.mx), age = pts.map(x => (now - Date.parse(x.d)) / 864e5), marks = [];
  const mark = (x, col, dash, text, w) => { if(isNum(x) && x > 0) marks.push({x, col, dash, text, w:w || 1.6}); };
  mark(p4, C.navy, 'dash', 'Giá 4 tuần gần nhất ' + f$2(p4)); mark(price, '#FF7000', 'solid', 'Giá thử ' + f$2(price), 2.2); mark(opt, C.good, 'dot', 'Tối ưu ' + f$2(opt));
  lanes.forEach(ln => { if(S.bep && S.bep.has(ln)) mark(beps.get(ln), LANE_COL[ln], 'dot', 'BEP ' + ln + ' ' + f$2(beps.get(ln))); });
  const xsAll = [...ps, ...marks.map(m => m.x)], lo = Math.min(...xsAll) * .94, hi = Math.max(...xsAll) * 1.06;
  const data = [{type:'scatter', mode:'markers', x:ps, y:pts.map(x => x.u), name:'Tuần đã bán', marker:{size:9, color:age, colorscale:[[0, '#002859'], [1, '#C9D6EA']], cmin:0, cmax:730, line:{width:1, color:'#fff'}, colorbar:{title:{text:'Ngày trước', font:{size:10}}, thickness:8, len:.6, outlinewidth:0}},
    customdata:pts.map(x => dmy(x.d)), hovertemplate:'Tuần %{customdata}<br>ASP %{x:$.2f} · %{y:,.0f} units<extra></extra>'}];
  if(src && isFinite(lo) && hi > lo){ const xs = Array.from({length:30}, (_, i) => lo * Math.pow(hi / lo, i / 29)); data.push({type:'scatter', mode:'lines', x:xs, y:xs.map(wk), name:'Đường cầu ước tính', line:{color:C.ink, width:1.4, dash:'dash'}, hoverinfo:'skip'}); }
  if(isNum(est)) data.push({type:'scatter', mode:'markers', x:[price], y:[est], marker:{size:13, color:'#FF7000', symbol:'diamond', line:{width:2, color:'#fff'}}, hovertemplate:`Giá thử ${f$2(price)} → ~${fN(est)} units / tuần<extra></extra>`});
  h.draw('mkcHist', data, h.lay({showlegend:false, hovermode:'closest', margin:{l:56, r:8, t:14 + marks.length * 15, b:44},
    xaxis:h.ax({type:'log', tickprefix:'$', range: isFinite(lo) && hi > lo ? [Math.log10(lo), Math.log10(hi)] : undefined, title:{text:'Giá bán trung bình tuần (log)', font:{size:11, color:C.muted}}}), yaxis:h.ax({type:'log', dtick:'D2', tickformat:',~g', title:{text:'Units / tuần (log)', font:{size:11, color:C.muted}}}),
    shapes:marks.map(m => ({type:'line', xref:'x', yref:'paper', x0:m.x, x1:m.x, y0:0, y1:1, line:{color:m.col, width:m.w, dash:m.dash}})),
    annotations:[...marks.map((m, i) => ({x:Math.log10(m.x), xref:'x', yref:'paper', y:1, yanchor:'bottom', yshift:(marks.length - 1 - i) * 15, text:m.text, showarrow:false, font:{size:10.5, color:m.col}, bgcolor:'rgba(255,255,255,.85)'})),
      ...(pts.length ? [] : [{text:'SKU chưa có tuần bán hàng nào trong 2 năm qua', showarrow:false, xref:'paper', yref:'paper', x:.5, y:.5, font:{size:13, color:C.muted}}])]}));
  const readTip = src ? info(`Đường cầu neo ở mức 4 tuần gần nhất (${fN(u4)} units / tuần tại ${f$2(p4)}). Giá tối ưu = giá cho CM3 / tháng cao nhất trong khoảng giá SKU đã bán (${f$2(Math.min(...ps))} – ${f$2(Math.max(...ps))}). Chưa tách mùa vụ, deal, ads.`) : '';
  el('mkcRead').innerHTML = (src === 'sku' ? `<b>Độ co giãn ≈ ${b.toFixed(2)}</b>${readTip} từ ${pts.length} tuần bán của chính SKU: giá tăng 10% thì số bán giảm khoảng ${((1 - Math.pow(1.1, b)) * 100).toFixed(0)}%.`
      : src === 'line' ? `<b>Độ co giãn ≈ ${b.toFixed(2)}</b>${readTip}, mượn từ ${l._elastN} ASIN trong product line vì SKU ${own ? 'cho hệ số ' + own.b.toFixed(2) + ' (ngoài −8…−0.3 hoặc giá gần như không đổi)' : 'chưa đủ 6 tuần bán'}.`
      : `<b>Chưa ước tính được số bán theo giá:</b> ${pts.length < 6 ? 'SKU chưa đủ 6 tuần bán' : 'giá SKU gần như không đổi hoặc hệ số co giãn ' + (own ? own.b.toFixed(2) : '') + ' không hợp lý'}, line cũng chưa có xu hướng để mượn. CM3 / unit và giá hòa vốn vẫn tính đủ.`)
    + (src && isNum(opt) && opt >= Math.max(...ps) * .995 ? ' Giá tối ưu đang ở mức cao nhất SKU từng bán: còn dư địa tăng giá nhưng chưa có dữ liệu kiểm chứng.' : '');
}

// ---------------------------------------------------------------- Classify ASINs drawer (specs per product line: Supabase for a line of
// the Market ASIN list, else the browser; see putSpecs)
function openDrawer(tab, o){ const l = lineBy(S.line); if(!l || !l.items) return; SPEC_SAVE.err = ''; S.dr = {open:true, tab:tab || 'map', q:(o && o.q) || '', only:!!(o && o.only), picked:new Set(), openMulti:null, draft:null, msg:'', bulkK:null}; drawDrawer(); }
function closeDrawer(){ S.dr.open = false; el('mkDrawer').innerHTML = ''; refreshLine(); }
function drawDrawer(){
  const host = el('mkDrawer'), R = S.dr, l = lineBy(S.line); if(!R.open || !l){ host.innerHTML = ''; return; }
  host.innerHTML = `<div class="mk-drawer-bg" data-act="dr-close"></div><aside class="mk-drawer" role="dialog" aria-modal="true" aria-label="Classify ASINs">
    <div class="mk-dr-head"><div><div class="section-title" style="margin:0">Product classification · ${esc(l.name)}</div><h3>${R.tab === 'map' ? 'Gắn spec cho từng ASIN' : 'Cấu hình spec của product line'}</h3></div><button type="button" class="btn small" data-act="dr-close">Đóng</button></div>
    <div class="mk-dr-tabs"><button type="button" data-drtab="map"${R.tab === 'map' ? ' class="on"' : ''}>Gắn spec cho ASIN</button><button type="button" data-drtab="schema"${R.tab === 'schema' ? ' class="on"' : ''}>Cấu hình spec</button></div>
    <div class="mk-dr-body" id="mkDrBody"></div></aside>`;
  if(R.tab === 'map') drawDrMap(l); else drawDrSchema(l);
}
function drawDrSave(){
  const s = el('mkDrSave'); if(!s) return;
  const err = SPEC_SAVE.line === S.line ? SPEC_SAVE.err : '';
  s.className = err ? 'mk-dn' : '';
  s.textContent = SPEC_SAVE.n ? ' · Đang lưu…' : err ? ' · ' + err : '';
}
const whoWhen = r => r && r.specs_by ? `${r.specs_by.replace(/@.*/, '')}${r.specs_at ? ', ' + String(r.specs_at).slice(8, 10) + '/' + String(r.specs_at).slice(5, 7) : ''}` : '';
function mapNote(l){
  if(!dbLine(l)) return 'Lưu tạm trên trình duyệt này' + (MARKET_REMOTE ? ' (line chưa có trong danh sách Market ASIN)' : '') + ' · viền cam = đã chỉnh tay · nền vàng = còn thiếu';
  const n = (l.items || []).filter(it => !specRow(l, it.asin)).length;
  return 'Lưu trên Supabase, dùng chung cả team' + (n ? ` · ${n} ASIN chưa có trong danh sách Market ASIN chỉ lưu tạm trên trình duyệt này` : '') +
    (canEditMarket() ? '' : ' · chỉ PIC / leader / manager sửa được') + ' · viền cam = đã chỉnh tay · nền vàng = còn thiếu';
}
function drawDrMap(l){
  const R = S.dr, dims = specDims(l);
  el('mkDrBody').innerHTML = !dims.length ? pending('Chưa có spec', 'Product line này chưa có spec nào. Mở tab "Cấu hình spec" để thêm, ví dụ Size, Color, Material.') : `<div class="mk-prog" id="mkDrProg"></div>
    <div class="mk-tools"><input type="search" id="mkDrQ" placeholder="Tìm ASIN, brand, SKU, tên sản phẩm" value="${esc(R.q)}" aria-label="Tìm ASIN"><label class="mk-chk"><input type="checkbox" id="mkDrOnly"${R.only ? ' checked' : ''}> Chỉ ASIN còn thiếu spec</label></div>
    <div id="mkDrBulk"></div>
    <div class="tablewrap mk-map" style="max-height:none"><table><thead><tr><th style="width:28px"><input type="checkbox" id="mkDrAll" aria-label="Chọn tất cả ASIN đang hiện"></th><th>Brand</th><th>ASIN</th><th>Sản phẩm</th>${dims.map(d => `<th>${esc(d.label)}</th>`).join('')}<th></th></tr></thead><tbody id="mkDrRows"></tbody></table></div>
    <div class="mk-dr-foot"><span class="v2-note">${mapNote(l)}<b id="mkDrSave" aria-live="polite"></b></span>${canClassify(l) ? '<button type="button" class="btn small" data-act="dr-resetmap">Bỏ mọi chỉnh tay của line</button>' : ''}<button type="button" class="btn primary small" data-act="dr-close">Xong</button></div>`;
  if(dims.length){ drawDrRows(l); drawDrSave(); }
}
function drRows(l){ const R = S.dr, q = R.q.trim().toLowerCase(); return l.items.filter(it => (!R.only || missingOf(l, it).length) && (!q || [it.asin, it.brand, it.sku, it.title].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => (b.y4a - a.y4a) || natCmp(a.brand, b.brand) || natCmp(a.asin, b.asin)); }
function drawDrRows(l){
  const R = S.dr, dims = specDims(l), rows = drRows(l), done = l.items.filter(it => !missingOf(l, it).length).length, ed0 = canClassify(l), dis = ed0 ? '' : ' disabled';
  const ov = new Map(l.items.map(it => [it.asin, manualOf(l, it.asin)]).filter(x => x[1]));
  el('mkDrProg').innerHTML = `<span><b>${done}/${l.items.length}</b> ASIN đã đủ spec</span><div class="bar"><span style="width:${l.items.length ? done / l.items.length * 100 : 0}%"></span></div><span class="v2-note">${ov.size} ASIN đã chỉnh tay · đang hiện ${rows.length}</span>`;
  if(!dims.some(d => d.key === R.bulkK)) R.bulkK = dims[0].key;
  const bd = dims.find(d => d.key === R.bulkK);
  el('mkDrBulk').innerHTML = R.picked.size && ed0 ? `<div class="mk-bulk">Đã chọn <b>${R.picked.size}</b> ASIN: gắn <select id="mkDrBulkK" aria-label="Spec">${dims.map(d => `<option value="${esc(d.key)}"${d.key === R.bulkK ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select> = <select id="mkDrBulkV" aria-label="Giá trị">${bd.values().map(v => `<option>${esc(v)}</option>`).join('')}</select>
    <button type="button" class="btn small primary" data-act="dr-bulk">Gắn cho ${R.picked.size} ASIN</button><button type="button" class="mk-link" data-act="dr-unpick">Bỏ chọn</button></div>` : '';
  el('mkDrAll').checked = rows.length > 0 && rows.every(it => R.picked.has(it.asin)); el('mkDrAll').disabled = !ed0;
  el('mkDrRows').innerHTML = rows.map(it => { const o = ov.get(it.asin) || {}, row = specRow(l, it.asin);
    const cells = dims.map(d => { const s = d.spec, v = d.get(it), ed = s.key in o;
      if(s.type === 'multi'){ const id = it.asin + '|' + s.key; return `<td><details class="${v.length ? '' : 'miss'}${ed ? ' ed' : ''}"${R.openMulti === id ? ' open' : ''} data-multi="${esc(id)}"><summary>${v.length ? v.length + ' mục: ' + esc(v.slice(0, 2).join(', ')) + (v.length > 2 ? '…' : '') : 'Chưa gắn'} ▾</summary><div>${s.values.map(x => `<label><input type="checkbox" data-mspec="${esc(s.key)}" data-asin="${esc(it.asin)}" value="${esc(x)}"${v.includes(x) ? ' checked' : ''}${dis}>${esc(x)}</label>`).join('')}</div></details></td>`; }
      return `<td><select data-spec="${esc(s.key)}" data-asin="${esc(it.asin)}"${dis} class="${v === UNM ? 'miss' : ''}${ed ? ' ed' : ''}" aria-label="${esc(s.key)} của ${esc(it.asin)}"><option value="">Chưa gắn</option>${s.values.map(x => `<option${x === v ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></td>`; }).join('');
    return `<tr${it.y4a ? ' style="background:#FFF8F2"' : ''}><td><input type="checkbox" data-pick="${esc(it.asin)}"${R.picked.has(it.asin) ? ' checked' : ''}${dis} aria-label="Chọn ${esc(it.asin)}"></td><td style="font-weight:800;color:${it.y4a ? '#C2540A' : 'var(--ink)'};white-space:nowrap">${esc(it.brand)}</td><td style="white-space:nowrap">${amz(it.asin)}${it.sku ? `<br><small style="color:var(--muted)">${esc(it.sku)}</small>` : ''}</td>
      <td style="min-width:200px;max-width:320px;font-size:11.8px;color:var(--muted)">${esc((it.title || '').slice(0, 110)) || '—'}</td>${cells}<td>${ov.has(it.asin) && ed0 ? `<button type="button" class="mk-link" data-undo="${esc(it.asin)}" title="Bỏ spec chỉnh tay của ASIN này${whoWhen(row) ? ' · sửa lần cuối: ' + esc(whoWhen(row)) : ''}">Hoàn tác</button>` : ''}</td></tr>`; }).join('')
    || `<tr><td colspan="${dims.length + 5}" class="v2-note" style="text-align:center;padding:18px">${R.only && !R.q ? 'Mọi ASIN đã đủ spec.' : 'Không ASIN nào khớp.'}</td></tr>`;
}
function drawDrSchema(l){
  const R = S.dr;
  if(!R.draft){ const s = schemaOf(l); R.draft = {specs:s.specs.map(x => ({key:x.key, orig:x.key, src:x.src || '', type:x.type, values:x.values.slice(), note:x.note || ''})), main:s.main || '', sub:s.sub || ''}; }
  const dr = R.draft;
  el('mkDrBody').innerHTML = `<div class="v2-note" style="margin-bottom:10px">Spec dùng cho bộ lọc, Sales mix và Market mix · ${schemaNote(l)}</div>
    ${dr.specs.map((s, i) => `<div class="mk-scard"><div class="top"><input type="text" class="nm" data-sf="key" data-i="${i}" value="${esc(s.key)}" placeholder="Tên spec, ví dụ Size" aria-label="Tên spec"><select data-sf="type" data-i="${i}" aria-label="Kiểu spec"><option value="single"${s.type === 'single' ? ' selected' : ''}>Một giá trị cho mỗi ASIN</option><option value="multi"${s.type === 'multi' ? ' selected' : ''}>Nhiều giá trị cho mỗi ASIN</option></select><button type="button" class="mk-link" data-sdel="${i}">Xóa spec</button></div>
      <div class="mk-chips">${s.values.map((v, j) => `<span>${esc(v)}<button type="button" data-vdel="${i}|${j}" aria-label="Xóa ${esc(v)}">✕</button></span>`).join('')}<input type="text" data-vadd="${i}" placeholder="Thêm giá trị rồi Enter" aria-label="Thêm giá trị cho ${esc(s.key)}"></div>
      <input type="text" class="note" data-sf="note" data-i="${i}" value="${esc(s.note)}" placeholder="Ghi chú cách phân loại (tuỳ chọn)" aria-label="Ghi chú"></div>`).join('') || pending('Chưa có spec', 'Bấm "Thêm spec" để tạo spec đầu tiên cho product line này.')}
    <button type="button" class="btn small" data-act="dr-addspec">+ Thêm spec</button>
    <div class="mk-scard" style="margin-top:12px"><div class="top"><b style="color:var(--navy)">Amazon category của line</b><span class="mk-pill pend" title="Cần lịch sử BSR theo ngày của từng category">BSR theo category: pending data integration</span></div>
      <div class="top" style="margin-top:8px"><input type="text" data-cf="main" value="${esc(dr.main)}" placeholder="Main category, ví dụ Sports &amp; Outdoors" style="flex:1" aria-label="Main category"><input type="text" data-cf="sub" value="${esc(dr.sub)}" placeholder="Sub category, ví dụ Strength Training Pull-Down Attachments" style="flex:1.4" aria-label="Sub category"></div></div>
    <div class="mk-dr-foot"><span id="mkDrMsg" class="${R.msg.startsWith('!') ? 'mk-dn' : 'mk-up'}">${esc(R.msg.replace(/^!/, ''))}</span>${canClassify(l) ? `<button type="button" class="btn small" data-act="dr-default"${R.busy ? ' disabled' : ''}>Khôi phục mặc định</button><button type="button" class="btn primary small" data-act="dr-saveschema"${R.busy ? ' disabled' : ''}>${R.busy ? 'Đang lưu…' : 'Lưu cấu hình'}</button>` : '<span class="v2-note">Chỉ PIC / leader / manager sửa được</span>'}</div>`;
}
function schemaNote(l){
  const line = D.marketLines.get(l.cat || l.name);
  if(!dbLine(l)) return (SCHEMA[l.key] ? 'đã chỉnh' : 'mặc định, lấy từ bảng đối thủ của file nghiên cứu') + ' · lưu tạm trên trình duyệt này';
  const by = line.spec_schema && line.updated_by ? ` · sửa lần cuối: ${line.updated_by.replace(/@.*/, '')}${line.updated_at ? ', ' + String(line.updated_at).slice(8, 10) + '/' + String(line.updated_at).slice(5, 7) : ''}` : '';
  return (line.spec_schema ? 'cấu hình trên Supabase, dùng chung cả team' : 'mặc định, lấy từ bảng đối thủ của file nghiên cứu · lưu sẽ ghi lên Supabase') + by;
}
async function saveSchema(l){
  const R = S.dr, dr = R.draft, names = dr.specs.map(s => s.key.trim());
  if(R.busy || !canClassify(l)) return;
  if(names.some(n => !n)){ R.msg = '!Có spec chưa đặt tên.'; return drawDrSchema(l); }
  if(new Set(names.map(n => n.toLowerCase())).size !== names.length){ R.msg = '!Tên spec bị trùng.'; return drawDrSchema(l); }
  if(dr.specs.some(s => !s.values.length)){ R.msg = '!Mỗi spec cần ít nhất một giá trị.'; return drawDrSchema(l); }
  const sch = {specs:dr.specs.map(s => ({key:s.key.trim(), src:s.src || (s.orig && s.orig !== s.key.trim() ? s.orig : '') || '', type:s.type, values:s.values.slice(), note:s.note.trim()})), main:dr.main.trim(), sub:dr.sub.trim()};
  // a renamed spec keeps the values already assigned by hand
  const ren = {}; dr.specs.forEach(s => { const k = s.key.trim(); if(s.orig && s.orig !== k) ren[s.orig] = k; });
  if(dbLine(l)){
    R.busy = true; R.msg = ''; drawDrSchema(l);
    try {
      const row = await marketRpc('market_save_schema', {p_line: l.cat, p_schema: sch, p_renames: ren});
      D.marketLines.set(l.cat, row);
      // as on the server: a renamed spec wins over a spec that already had the new name
      (D.marketAsins.get(l.cat) || new Map()).forEach(r => { const e = Object.entries(r.specs || {}); if(!e.some(([k]) => Object.hasOwn(ren, k))) return;
        r.specs = Object.fromEntries([...e.filter(([k]) => !Object.hasOwn(ren, k)), ...e.filter(([k]) => Object.hasOwn(ren, k)).map(([k, v]) => [ren[k], v])]); });
    } catch(e){ R.busy = false; R.msg = '!Không lưu được: ' + (e.message || e); return lineBy(S.line) === l && S.dr.open && R.tab === 'schema' ? drawDrSchema(l) : undefined; }
    R.busy = false;
  } else { SCHEMA[l.key] = sch; saveSchemaLS(); }
  const ov = OVR[l.key] || {};
  Object.entries(ren).forEach(([a, b]) => Object.values(ov).forEach(o => { if(a in o){ o[b] = o[a]; delete o[a]; } }));
  saveMap(); S.sel[l.key] = {}; l.schema0 = null; R.draft = null; R.msg = dbLine(l) ? 'Đã lưu cấu hình spec lên Supabase.' : 'Đã lưu cấu hình spec.';
  if(S.dr.open && S.dr === R && lineBy(S.line) === l) drawDrawer();   // either tab: the map's columns follow the new specs
}
// back to the configuration derived from the research table (on Supabase too for a shared line)
async function resetSchema(l){
  const R = S.dr;
  const shared = dbLine(l) && D.marketLines.get(l.cat)?.spec_schema;
  if(R.busy || !canClassify(l) || !window.confirm('Khôi phục cấu hình spec mặc định của ' + l.name + '?' + (shared ? ' Cấu hình dùng chung trên Supabase của cả team cũng về mặc định.' : '') + ' Spec đã chỉnh tay cho từng ASIN vẫn được giữ.')) return;
  const here = () => S.dr.open && S.dr === R && lineBy(S.line) === l;
  if(shared){
    R.busy = true; R.msg = ''; drawDrSchema(l);
    try { D.marketLines.set(l.cat, await marketRpc('market_save_schema', {p_line: l.cat, p_schema: null, p_renames: {}})); }
    catch(e){ R.busy = false; R.msg = '!Không lưu được: ' + (e.message || e); if(here() && R.tab === 'schema') drawDrSchema(l); else H().toast('Không khôi phục được cấu hình: ' + (e.message || e)); return; }
    R.busy = false;
  }
  if(!dbLine(l)){ delete SCHEMA[l.key]; saveSchemaLS(); }
  S.sel[l.key] = {}; l.schema0 = null; R.draft = null; R.msg = 'Đã về cấu hình mặc định.';
  if(here()) drawDrawer();
}

// ---------------------------------------------------------------- shell, scope bar, orchestration
function buildShell(v){
  v.innerHTML = `<div class="filterbar mk-scope" id="mkScope">
      <div class="fld f-pic"><label for="mkPic">PIC</label><select id="mkPic"></select></div>
      <div class="fld f-main"><label for="mkMain">Main PL</label><select id="mkMain"></select></div>
      <div class="fld key f-line"><label for="mkLine" id="mkLineLbl">Product line</label><select id="mkLine"></select></div>
      <div class="fld"><label id="mkPeriodLbl">Kỳ</label><span id="mkPeriodW"></span></div>
      <div class="fld f-cmp"><label for="mkCmp">So với</label><select id="mkCmp"><option value="prev">Kỳ liền trước</option><option value="yoy">Cùng kỳ năm trước</option></select></div>
      <label class="mk-chk" title="Bỏ SKU kênh SPT khỏi số nội bộ (CM3, tồn kho) và ASIN Yes4All; lọc Channel trong line sẽ thay thế"><input type="checkbox" id="mkNoSpt"> Exclude SPT</label>
      <label class="mk-chk" id="mkLiveW" hidden title="Bỏ khỏi portfolio, map, scorecard và deep dive các line không còn SKU Yes4All đang bán (mọi SKU Inactived / Withdrawal / Obsoleted, hoặc chưa có SKU Y4A)"><input type="checkbox" id="mkLive"> <span id="mkLiveT">Ẩn line đã withdrawal / không có SKU Y4A</span></label>
    </div>
    <div class="mk-under"><div class="mk-fresh" id="mkFresh"></div></div>
    <div id="mkMsg"></div><div id="mkDaily"></div><div id="mkMgr" hidden></div>
    <div id="mkDrawer"></div>
    <div class="mk-calpop" id="mkCalPop" hidden role="dialog" aria-labelledby="mkCalTitle">
      <h4 id="mkCalTitle">Kỳ</h4>
      <div class="ps" id="mkCalPs" role="group" aria-label="Mốc có sẵn"></div>
      <div class="sep">Tùy chọn ngày</div>
      <div class="row"><label>Từ ngày<input type="date" id="mkCalFrom"></label><label>Đến ngày<input type="date" id="mkCalTo"></label></div>
      <div class="pv" id="mkCalPv"></div><div class="nt" id="mkCalNt"></div>
      <div class="cact"><button type="button" class="btn small" data-calx>Hủy</button><button type="button" class="btn small primary" id="mkCalOk" data-calok>Áp dụng</button></div>
    </div>`;
}
function drawScope(){
  const pics = [...new Set(ROWS.map(r => r.pic).filter(Boolean))].sort(); if(S.pic && !pics.includes(S.pic)) S.pic = '';
  const mains = [...new Set(ROWS.filter(r => !S.pic || r.pic === S.pic).map(r => r.mainPL).filter(Boolean))].sort(); if(S.main && !mains.includes(S.main)) S.main = '';
  const lines = scopeLines();
  if(!lines.some(l => l.key === S.line)) S.line = (lines.find(l => l.kind === 'asin') || lines.find(l => l.covered) || lines[0] || {}).key || '';
  const mgr = S.view === 'managerial', opt = (v, t, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`;
  syncNav();
  el('mkPic').innerHTML = opt('', 'Tất cả PIC', S.pic) + pics.map(p => opt(p, p, S.pic)).join('');
  el('mkMain').innerHTML = opt('', 'Tất cả Main PL', S.main) + mains.map(p => opt(p, p, S.main)).join('');
  const lab = l => l.name + (l.skus.length ? ` (${l.skus.length} SKU)` : ''), kxL = lines.filter(l => l.src === 'keepa'), cov = lines.filter(l => l.kind !== 'internal' && l.src !== 'keepa'), int = lines.filter(l => l.kind === 'internal');
  const grp = (t, ls) => (ls.length ? `<optgroup label="${t}">${ls.map(l => opt(l.key, lab(l), S.line)).join('')}</optgroup>` : '');
  el('mkLine').innerHTML = grp('Có số bán thị trường (Helium 10)', cov) + grp('Thị trường ước tính từ Keepa', kxL) + grp('Chỉ có số nội bộ (chưa có market data)', int) || '<option value="">Không có product line</option>';
  el('mkLineLbl').textContent = mgr ? 'Product line (deep dive)' : 'Product line';
  el('mkPeriodW').innerHTML = periodBtn(S.view, 'mkPeriod') + '<span class="mk-prng" id="mkPeriodRng"></span>';
  el('mkCmp').value = S.cmp; el('mkNoSpt').checked = S.nospt;
  el('mkLiveW').hidden = !mgr; el('mkLive').checked = S.liveOnly;
  if(mgr){ const nDead = D.lines.filter(l => inScope(l) && !liveLine(l)).length; el('mkLiveT').textContent = `Ẩn line đã withdrawal / không có SKU Y4A${nDead ? ` (${nDead})` : ''}`; }
  el('mkPic').title = el('mkMain').title = 'Line không có SKU của team chỉ hiện khi chọn Tất cả PIC / Main PL';
  const l = lineBy(S.line), today = todayISO(), old = d => d && (Date.parse(today) - Date.parse(d)) / 864e5 > 45, chips = [];
  // Helium 10: the last day of the export, and the last complete month the monthly numbers use
  const hm = D.h10meta, hTip = hm ? ` Export Helium 10: ${dmy(hm.period_from)} – ${dmy(hm.period_to)}, ${hm.asins} ASIN, nhập lúc ${dmy(String(hm.imported_at).slice(0, 10))}.` : '';
  if(l && l.src === 'h10') chips.push(`<span class="mk-src${old(l.asOf) ? ' old' : ''}" title="${esc(H10_SRC + hTip)}">Market <b>Helium 10</b> tới <b>${dmy(l.asOf)}</b>${l.months.length ? ` · tháng đủ: ${mLab(l.months[l.months.length - 1])}` : ''}</span>`);
  else if(l && l.src === 'keepa') chips.push(`<span class="mk-src" title="${esc(KEEPA_SRC)} ${l.kx.comp} ASIN đối thủ có số bán.">Market <b>ước tính Keepa</b> tới <b>${dmy(l.asOf)}</b></span>`);
  else if(l) chips.push(l.asOf ? `<span class="mk-src${old(l.asOf) ? ' old' : ''}" title="Kỳ được tính lùi từ tháng cuối mà nguồn của product line có dữ liệu, không phải từ hôm nay.">Market data tới <b>${dmy(l.asOf)}</b></span>`
    : l.vr.length ? `<span class="mk-src old" title="Nguồn chỉ có 1 kỳ">Market data <b>${esc(l.snapPeriod || '1 kỳ')}</b></span>` : `<span class="mk-src old">Market data <b>chưa có</b></span>`);
  if(hm && mgr && !(l && l.src === 'h10')) chips.push(`<span class="mk-src${old(hm.period_to) ? ' old' : ''}" title="${esc(H10_SRC + hTip)}">Helium 10 tới <b>${dmy(hm.period_to)}</b></span>`);
  if(l && l.unitOnly) chips.push('<span class="mk-src old" title="Số theo brand trong file của line này là units, không phải doanh thu. Share và tăng trưởng tính theo units; line không cộng vào market size $.">Nguồn tính theo <b>units</b></span>');
  if(D.keepaAt) chips.push(`<span class="mk-src${old(D.keepaAt.slice(0, 10)) ? ' old' : ''}" title="Buy Box, BSR, rating hiện tại từ file Keepa">Keepa <b>${dmy(D.keepaAt.slice(0, 10))}</b></span>`);
  if(mgr) chips.push(D.intLast ? `<span class="mk-src" title="Tháng đủ ngày gần nhất của sales nội bộ, dùng cho GMV và CM3">Sales nội bộ tới <b>${mLab(D.intLast)}</b></span>` : `<span class="mk-src">${D.intErr ? 'Sales nội bộ: không tải được' : 'Đang tải sales nội bộ…'}</span>`);
  el('mkFresh').innerHTML = chips.join('');
}
async function renderDeep(){
  const l = lineBy(S.line);
  el('mkDeepName').textContent = l ? l.name : 'Chưa chọn product line';
  el('mkDeepPath').innerHTML = pathHTML(['Deep dive', S.main || 'Portfolio', l ? l.name : '']);
  if(!l) el('mkDeepRead').innerHTML = el('mkLShare').innerHTML = '';
  if(!l){ ['mkLocalM', 'mkLKpis', 'mkCalcCard'].forEach(id => { el(id).innerHTML = ''; }); return; }
  el('mkDeepCtl').innerHTML = `<span class="v2-note">${l.skus.length ? l.skus.length + ' SKU của team' + (l.pic ? ' · PIC ' + esc(l.pic) : '') : 'Không có SKU của team'}</span><button type="button" class="btn small" data-act="todaily">Mở Daily view của line này</button>`;
  if(!l.items){ el('mkLKpis').innerHTML = '<div class="v2-note">Đang tải bảng ASIN của ' + esc(l.name) + '…</div>'; await ensureItems(l); if(S.line !== l.key || S.view !== 'managerial') return; }
  drawLocal(el('mkLocalM'), l); drawLKpis(l); drawMix(l); drawLand(l); drawCalc(l);
}
async function renderMgr(){
  if(!D.int && !D.intErr && !D.intLoading){
    loadInternal().then(() => { if(root.V2.activeTab === 'mk' && S.view === 'managerial') refresh(); });
  }
  const host = el('mkMgr'); if(!host.dataset.built){ buildMgr(); host.dataset.built = '1'; }
  const stats = scopeLines().map(l => lineStats(l));
  const qn = k => stats.filter(s => s.q === k).length, qs = Object.keys(QUAD).filter(qn);
  el('mkQTitle').textContent = qs.length ? 'Chất lượng tăng trưởng: ' + qs.map(k => `${qn(k)} line ${QUAD[k].label.toLowerCase()}`).join(', ')
    : !D.int && !D.intErr ? 'Chất lượng tăng trưởng: đang tải sales nội bộ để tính CM3…' : 'Chất lượng tăng trưởng: chưa line nào đủ cả Share Δ và Δ CM3 %';
  const wins = new Map(); stats.forEach(s => { if(s.series && s.w && s.w.curOK){ const k = s.w.cur.join(); wins.set(k, (wins.get(k) || 0) + 1); } });
  const top = [...wins].sort((a, b) => b[1] - a[1])[0], ms = top ? top[0].split(',') : [], other = top ? sum([...wins.values()]) - top[1] : 0;
  (S.lastRange || (S.lastRange = {})).managerial = ms.length ? {from:ms[0], to:addDaysIso(mAdd(ms[ms.length - 1], 1), -1)} : null;
  if(el('mkPeriodRng')) el('mkPeriodRng').innerHTML = ms.length ? `<b>${esc(winLabel(ms))}</b> · ${ms.length} tháng${other ? ` <span title="Kỳ có số thị trường gần nhất khác nhau giữa các nguồn">(${other} line khác kỳ)</span>` : ''}` : stats.some(s => s.l.months.length) ? '<span class="mk-warn">không line nào có đủ dữ liệu cho kỳ này</span>' : '';
  drawHero(stats); drawMKpis(stats); drawMap(stats); drawGap(stats); drawScore(stats);
  await renderDeep();
}
const resizePlots = () => setTimeout(() => document.querySelectorAll('#view-mk .js-plotly-plot').forEach(p => { try { if(p.offsetParent) Plotly.Plots.resize(p); } catch(e){} }), 60);
async function refresh(){
  drawScope();
  el('mkDaily').hidden = S.view !== 'daily'; el('mkMgr').hidden = S.view !== 'managerial';
  if(S.view === 'daily') await renderDaily(); else await renderMgr();
  resizePlots();
}
const refreshLine = () => (S.view === 'daily' ? renderDaily() : renderDeep());
function pickLine(key, scroll){
  if(!lineBy(key)) return;
  if(key !== S.line){ S.line = key; S.focusBrand = null; S.openDD = null; S.bar.hidden = new Set(); S.deal.hidden = false; }
  saveState();
  const p = refresh();
  if(scroll && S.view === 'managerial') p.then(() => { const d = el('mkDeep'); if(d) d.scrollIntoView({behavior:'smooth', block:'start'}); });
}
MKT.prefetch = function(){
  if(!D.loading){
    D.loading = loadCore();
    D.loading.catch(() => { D.loading = null; });
  }
  return D.loading;
};
MKT.render = async function(){
  const v = el('view-mk'); if(!v || !root.V2 || !root.V2.h) return;
  if(!v.dataset.mk){ buildShell(v); bind(v); v.dataset.mk = '1'; }
  if(!D.ready){
    el('mkMsg').innerHTML = '<div class="v2-note" style="padding:14px 4px">Đang tải dữ liệu thị trường…</div>';
    try { await MKT.prefetch(); }
    catch(e){ console.error('market', e); el('mkMsg').innerHTML = H().missingSchema(e) ? '<div class="notice">Chưa có các bảng market trong Supabase. Chạy <b>supabase_market_ingest.sql</b> và <b>supabase_market_h10_v2.sql</b>.</div>' : '<div class="notice">Không tải được dữ liệu thị trường: ' + esc(e.message || e) + '</div>'; return; }
  }
  el('mkMsg').innerHTML = MARKET_REMOTE && D.marketErrors.length
    ? `<div class="notice">Chưa tải được ${esc(D.marketErrors.join(', '))} từ Supabase. Tải lại trang để thử lại.</div>` : '';
  if(typeof Plotly === 'undefined' && root.ttPlotlyP) await root.ttPlotlyP.catch(() => {});
  if(D.rowsRef !== ROWS || !D.lines.length) buildLines();
  await refresh();
};

// ---------------------------------------------------------------- hover card of an ASIN link ([data-pid])
// Keepa product (image, title, Buy Box, rating, bought in past month), else the row of the current line.
// The card itself is V2.hoverCard (v2.js), shared with VM deal.
function pidInfo(asin){
  const k = D.kx.prod.get(asin) || {}, l = lineBy(S.line), it = l && l.items ? l.items.find(x => x.asin === asin) : null, brand = k.brand || (it && it.brand) || '';
  return {...k, brand, title: k.title || (it && it.title) || '', y4a: it ? it.y4a : isY4A(brand), badge: amazonBadge((D.kx.deals || []).find(x => x.asin === asin && x.type === 'amazon_deal' && !x.end_utc))};
}

// ---------------------------------------------------------------- events (one delegate on the tab)
function act(name, b){
  const l = lineBy(S.line), R = S.dr;
  switch(name){
    case 'classify': return openDrawer('map');
    case 'classify-missing': return openDrawer('map', {only:true});
    case 'clearsel': if(l) S.sel[l.key] = {}; S.openDD = null; return refreshLine();
    case 'todaily': return setView('daily');
    case 'show-hidden-deals': S.deal.hidden = !S.deal.hidden; return renderDaily();
    case 'toggle-deal': return toggleDeal(b);
    case 'export-weekly': return void exportWeekly();
    case 'track-asins': return l && trackAsins(l);
    case 'optprice': if(isNum(CALC.opt)){ el('mkcPrice').value = CALC.opt.toFixed(2); el('mkcSlide').value = CALC.opt; if(el('mkcScale').value === '1') calcSetRev(); calcCompute(); } return;
    case 'calcreset': return calcReset();
    case 'dr-close': return closeDrawer();
    case 'dr-unpick': R.picked = new Set(); return drawDrRows(l);
    case 'dr-bulk': { const d = specDims(l).find(x => x.key === R.bulkK), v = el('mkDrBulkV').value; if(!d || !v) return;
      if(!canClassify(l)) return;
      putSpecs(l, l.items.filter(it => R.picked.has(it.asin)).flatMap(it => { if(d.type !== 'multi') return [{it, set:{[d.spec.key]: v}}];
        const cur = d.get(it); return cur.includes(v) ? [] : [{it, set:{[d.spec.key]: d.spec.values.filter(x => x === v || cur.includes(x))}}]; }));
      H().toast(`Đã gắn ${d.label} = ${v} cho ${R.picked.size} ASIN`); R.picked = new Set(); return drawDrRows(l); }
    case 'dr-resetmap': { const its = l.items.filter(it => manualOf(l, it.asin)); if(canClassify(l) && its.length && window.confirm(`Bỏ mọi spec đã chỉnh tay của ${l.name} (${its.length} ASIN)?` + (dbLine(l) ? ' Bản dùng chung trên Supabase cũng bị xóa.' : ''))){ putSpecs(l, its.map(it => ({it, clear:true}))); drawDrRows(l); } return; }
    case 'dr-addspec': R.draft.specs.push({key:'', orig:'', src:'', type:'single', values:[], note:''}); R.msg = ''; return drawDrSchema(l);
    case 'dr-default': return void resetSchema(l);
    case 'dr-saveschema': return void saveSchema(l);
  }
}
function onClick(e){
  const t = e.target, q = s => t.closest(s), l = lineBy(S.line), v = el('view-mk'); let b;
  if((b = q('[data-pmenu]'))) return S.cal && S.cal.a === b.id ? calClose() : calOpen(b.dataset.pmenu, b);
  if((b = q('[data-pset]')) && S.cal){ S.period[S.cal.v] = b.dataset.pset; calClose(); saveState(); return void refresh(); }
  if(q('[data-calok]')) return calApply();
  if(q('[data-calx]')) return calClose();
  if((b = q('#mkSubM [data-v]'))){ S.bar.sub = b.dataset.v; return void renderDaily(); }
  if((b = q('[data-dd]'))){ S.openDD = S.openDD === b.dataset.dd ? null : b.dataset.dd; v.querySelectorAll('.mk-dd').forEach(x => x.classList.toggle('open', x.firstElementChild.dataset.dd === S.openDD)); return; }
  if(!l) return;
  if((b = q('#mkTbl [data-remove-competitor]'))) return void removeCompetitor(l, b);
  if((b = q('#mkDeals [data-deal-sort]'))){
    const key = b.dataset.dealSort, focused = document.activeElement === b;
    S.deal.dir = S.deal.sort === key ? -S.deal.dir : dealDefaultDir(key);
    S.deal.sort = key;
    drawDeals(l, dailyCtx(l));
    if(focused) el('mkDeals').querySelector(`[data-deal-sort="${key}"]`)?.focus({preventScroll:true});
    return;
  }
  if((b = q('[data-clear]'))){ delete selOf(l)[b.dataset.clear]; S.openDD = null; return void refreshLine(); }
  if((b = q('[data-untag]'))){ const [k, val] = JSON.parse(b.dataset.untag), s = selOf(l)[k]; if(s) s.delete(val); return void refreshLine(); }
  if((b = q('[data-act]'))) return void act(b.dataset.act, b);
  if((b = q('[data-drtab]'))){ S.dr.tab = b.dataset.drtab; S.dr.msg = ''; return drawDrawer(); }
  if((b = q('[data-undo]'))){ const it = l.items.find(x => x.asin === b.dataset.undo); if(it && canClassify(l)) putSpecs(l, [{it, clear:true}]); return drawDrRows(l); }
  if((b = q('[data-vdel]'))){ const [i, j] = b.dataset.vdel.split('|').map(Number); S.dr.draft.specs[i].values.splice(j, 1); return drawDrSchema(l); }
  if((b = q('[data-sdel]'))){ S.dr.draft.specs.splice(+b.dataset.sdel, 1); return drawDrSchema(l); }
  if(q('.mk-drawer')) return;
  if((b = q('[data-lg]'))){ const x = b.dataset.lg, hs = S.bar.hidden; if(hs.has(x)) hs.delete(x); else hs.add(x); return void renderDaily(); }
  if((b = q('#mkBarMetric [data-v]'))){ S.bar.metric = b.dataset.v; return void renderDaily(); }
  if((b = q('#mkBarView [data-v]'))){ S.bar.view = b.dataset.v; return void renderDaily(); }
  if((b = q('#mkMapMode [data-v]'))){ S.map = b.dataset.v; return void renderMgr(); }
  if((b = q('#mkMixMetric [data-v]'))){ S.mix.metric = b.dataset.v; return drawMix(l); }
  if((b = q('#mkLandMode [data-v]'))){ S.land = b.dataset.v; S.focusBrand = null; return drawLand(l); }
  if((b = q('[data-map]'))) return openDrawer('map', {q:b.dataset.map});
  if((b = q('#mkTbl th[data-sort]'))){ const T = S.tbl, k = b.dataset.sort; if(T.k === k) T.d = -T.d; else { T.k = k; T.d = /^(brand|asin|spec:)/.test(k) ? 1 : -1; } return void renderDaily(); }
  if((b = q('#mkScore th[data-sort]'))){ const T = S.score, k = b.dataset.sort; if(T.k === k) T.d = -T.d; else { T.k = k; T.d = k === 'name' ? 1 : -1; } return void renderMgr(); }
  if((b = q('[data-mixv]'))){ const [k, val] = JSON.parse(b.dataset.mixv), sel = selOf(l), s = sel[k] || (sel[k] = new Set()); if(s.has(val)) s.delete(val); else s.add(val); return void renderDeep(); }
  if((b = q('[data-line]'))) return pickLine(b.dataset.line, true);
  if((b = q('[data-brand]'))){ S.focusBrand = S.focusBrand === b.dataset.brand ? null : b.dataset.brand; return drawLand(l); }
  if((b = q('[data-bep]'))){ const s = S.bep || (S.bep = new Set()), x = b.dataset.bep; if(s.has(x)) s.delete(x); else s.add(x); return calcCompute(); }
}
function onChange(e){
  const t = e.target, id = t.id, l = lineBy(S.line), R = S.dr;
  if(id === 'mkPic'){ S.pic = t.value; S.main = ''; return void refresh(); }
  if(id === 'mkMain'){ S.main = t.value; return void refresh(); }
  if(id === 'mkLine') return pickLine(t.value, false);
  if(id === 'mkCmp' || id === 'mkCmpF'){ S.cmp = t.value; saveState(); return void refresh(); }
  if(id === 'mkCalFrom' || id === 'mkCalTo') return calPreview();
  if(id === 'mkNoSpt'){ S.nospt = t.checked; return void refresh(); }
  if(id === 'mkLive'){ S.liveOnly = t.checked; saveState(); return void refresh(); }
  if(!l) return;
  if(t.matches('.mk-menu input[data-k]')){ const sel = selOf(l), s = sel[t.dataset.k] || (sel[t.dataset.k] = new Set()); if(t.checked) s.add(t.dataset.val); else s.delete(t.dataset.val); return void refreshLine(); }
  if(id === 'mkBarGrain' && Object.hasOwn(CHART_GRAINS, t.value)){
    S.bar.grain = t.value;
    try { localStorage.setItem(LS.grain, t.value); } catch(e){}
    return void renderDaily();
  }
  if(id === 'mkBarStack'){ S.bar.stack = t.value; S.bar.hidden = new Set(); return void renderDaily(); }
  if(id === 'mkBarAsp'){ S.bar.asp = t.checked; return void renderDaily(); }
  if(id === 'mkDealF'){ S.deal.f = t.value; return void renderDaily(); }
  if(id === 'mkDealS'){ S.deal.sort = t.value; S.deal.dir = dealDefaultDir(t.value); return drawDeals(l, dailyCtx(l)); }
  if(id === 'mkMixDim'){ S.mix.dim = t.value; return drawMix(l); }
  if(id === 'mkcSku') return void calcLoad(t.value);
  if(id === 'mkcLane'){ (S.bep || (S.bep = new Set())).add(t.value); calcSetRev(); return calcCompute(); }
  if(id === 'mkcScale'){ calcSetRev(); return calcCompute(); }
  // drawer
  if(id === 'mkDrOnly'){ R.only = t.checked; return drawDrRows(l); }
  if(id === 'mkDrAll'){ drRows(l).forEach(it => { if(t.checked) R.picked.add(it.asin); else R.picked.delete(it.asin); }); return drawDrRows(l); }
  if(id === 'mkDrBulkK'){ R.bulkK = t.value; return drawDrRows(l); }
  if(t.dataset.pick){ if(t.checked) R.picked.add(t.dataset.pick); else R.picked.delete(t.dataset.pick); return drawDrRows(l); }
  if(t.dataset.spec){ const it = l.items.find(x => x.asin === t.dataset.asin); if(it && canClassify(l)) putSpecs(l, [{it, set:{[t.dataset.spec]: t.value || null}}]); return drawDrRows(l); }
  if(t.dataset.mspec){ const it = l.items.find(x => x.asin === t.dataset.asin), d = specDims(l).find(x => x.spec.key === t.dataset.mspec); if(it && d && canClassify(l)){ const cur = new Set(d.get(it)); if(t.checked) cur.add(t.value); else cur.delete(t.value); putSpecs(l, [{it, set:{[d.spec.key]: d.spec.values.filter(x => cur.has(x))}}]); R.openMulti = it.asin + '|' + d.spec.key; } return drawDrRows(l); }
  if(t.dataset.sf && R.draft){ R.draft.specs[+t.dataset.i][t.dataset.sf] = t.value; return; }
  if(t.dataset.cf && R.draft){ R.draft[t.dataset.cf] = t.value; return; }
}
function onInput(e){
  const t = e.target, id = t.id;
  if(id === 'mkCalFrom' || id === 'mkCalTo') return calPreview();
  if(id === 'mkcSlide' || id === 'mkcPrice'){ if(id === 'mkcSlide') el('mkcPrice').value = (+t.value).toFixed(2); else el('mkcSlide').value = t.value; if(el('mkcScale').value === '1') calcSetRev(); return calcCompute(); }
  if(id === 'mkcAds' || id === 'mkcPromo' || id === 'mkcRev') return calcCompute();
  if(id === 'mkDrQ'){ S.dr.q = t.value; const l = lineBy(S.line); if(l) drawDrRows(l); }
}
function onKey(e){
  const t = e.target;
  if(e.key === 'Enter' && t.dataset && t.dataset.vadd != null && S.dr.draft){ const s = S.dr.draft.specs[+t.dataset.vadd], v = t.value.trim(); e.preventDefault(); if(v && !s.values.includes(v)){ s.values.push(v); drawDrSchema(lineBy(S.line)); const n = document.querySelector(`[data-vadd="${t.dataset.vadd}"]`); if(n) n.focus(); } return; }
  if((e.key === 'Enter' || e.key === ' ') && t.matches && t.matches('.mk-gb[data-line]')){ e.preventDefault(); pickLine(t.dataset.line, true); }
}
function bind(v){
  v.addEventListener('mouseover', popPlace); v.addEventListener('focusin', popPlace);
  // Market › Daily / Managerial in the left menu: switch in place, no reload (ctrl / middle click still opens a tab)
  const rail = document.getElementById('dRail');
  // From another tab of the page the click also opens the Market tab (DashNav), with the view picked.
  if(rail) rail.addEventListener('click', e => {
    const a = e.target.closest('a[data-mkv]'); if(!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    if(window.DASH_TAB === 'mk') return setView(a.dataset.mkv);
    if(VIEWS[a.dataset.mkv]){ S.view = a.dataset.mkv; S.openDD = null; saveState(); }
    if(window.DashNav) window.DashNav('mk', true); else location.href = a.href;
  });
  window.V2.hoverCard(v, pidInfo);
  v.addEventListener('click', onClick); v.addEventListener('change', onChange); v.addEventListener('input', onInput); v.addEventListener('keydown', onKey);
  v.addEventListener('toggle', e => { const d = e.target; if(d.dataset && d.dataset.multi && !d.open && S.dr.openMulti === d.dataset.multi) S.dr.openMulti = null; }, true);
  document.addEventListener('click', e => { if(S.openDD && !e.target.closest('.mk-dd')){ S.openDD = null; v.querySelectorAll('.mk-dd.open').forEach(x => x.classList.remove('open')); } });
  // the calendar closes on a click outside it or Escape, and follows its button when the page scrolls
  document.addEventListener('click', e => { if(S.cal && !e.target.closest('#mkCalPop, [data-pmenu]')) calClose(); });
  addEventListener('scroll', () => { if(S.cal) calPlace(); }, {passive:true}); addEventListener('resize', () => { if(S.cal) calPlace(); });
  document.addEventListener('keydown', e => { if(e.key === 'Escape' && S.cal){ calClose(); return; } });
  document.addEventListener('keydown', e => { if(e.key !== 'Escape') return; if(S.dr.open) closeDrawer(); else if(S.openDD){ S.openDD = null; v.querySelectorAll('.mk-dd.open').forEach(x => x.classList.remove('open')); } });
}
// for tests and the console
MKT._ = {S, D, CALC, exportWeeks, weeklyTable, exportWeekly, lineStats, mktStats, windowOf, dailyCtx, priceSignals, lineBy, scopeLines, visible, selOf, filteredMonthly, refresh, pickLine, openDrawer};
})();
