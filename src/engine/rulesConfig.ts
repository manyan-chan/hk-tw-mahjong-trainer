/**
 * Exact Hong Kong-Style Taiwanese 16-Tile Mahjong Rules & Scoring Table.
 * Faithfully encodes every item, handwritten modification, and note from the user's chart.
 */

export type FaanCategory =
  | '花字將類'
  | '胡牌型式'
  | '胡牌狀態'
  | '胡牌時態'
  | '胡牌組合'
  | '組合(順子)'
  | '組合(刻子)'
  | '組合(四歸)'
  | '組合(般高)'
  | '現金獎'
  | '罰則';

export interface FaanRuleDef {
  id: string;
  name: string;
  category: FaanCategory;
  defaultFaan: number;
  description: string;
  starred?: boolean; // * 指定胡牌組合 (特殊牌型，門清自摸僅計自摸+1)
  isCashBonus?: boolean;
  isPenalty?: boolean;
  isNoteFormula?: boolean; // e.g. 莊家 2n+1
}

export const FAAN_CATALOG: readonly FaanRuleDef[] = [
  // === 花字將類 ===
  { id: 'zheng_hua', name: '正花', category: '花字將類', defaultFaan: 2, description: '與門風對應之花牌（東1春梅、南2夏蘭、西3秋菊、北4冬竹）' },
  { id: 'lan_hua', name: '爛花', category: '花字將類', defaultFaan: 1, description: '非門風對應之花牌，每隻計1番' },
  { id: 'wu_hua', name: '無花', category: '花字將類', defaultFaan: 1, description: '胡牌時完全沒有花牌（與無字花不重複）' },
  { id: 'liu_hua_bu_zheng', name: '六花不正', category: '花字將類', defaultFaan: 20, description: '集齊六張花牌，且不含自己門風的兩張正花' },
  { id: 'wu_zi', name: '無字', category: '花字將類', defaultFaan: 1, description: '整副牌不含任何風牌或三元牌（斷么九/缺一門加計無字）' },
  { id: 'jiang_yan', name: '將眼', category: '花字將類', defaultFaan: 1, description: '以二、五、八數牌作眼（嚦咕嚦咕不計將眼）' },
  { id: 'wu_zi_hua', name: '無字花', category: '花字將類', defaultFaan: 5, description: '同時無字牌及無花牌（取代單獨無字+無花）' },
  { id: 'zi_si_feng', name: '字(四風)', category: '花字將類', defaultFaan: 1, description: '非正位亦非正圈之風牌刻子/槓子，每組1番' },
  { id: 'zheng_wei_zi', name: '正位字', category: '花字將類', defaultFaan: 1, description: '門風刻子/槓子額外+1番（合共2番）' },
  { id: 'zheng_quan_zi', name: '正圈字', category: '花字將類', defaultFaan: 1, description: '圈風刻子/槓子額外+1番（合共2番，若雙風則共3番）' },
  { id: 'san_yuan_pai', name: '三元牌', category: '花字將類', defaultFaan: 2, description: '中、發、白任一組刻子/槓子，每組2番' },
  { id: 'xiao_san_feng', name: '小三風', category: '花字將類', defaultFaan: 15, description: '兩組風牌刻子加一對風牌作眼（不另計單風刻）' },
  { id: 'da_san_feng', name: '大三風', category: '花字將類', defaultFaan: 30, description: '三組風牌刻子（不另計單風刻）' },
  { id: 'xiao_si_xi', name: '小四喜', category: '花字將類', defaultFaan: 60, description: '三組風牌刻子加第四種風牌作眼（不另計風刻/三風）' },
  { id: 'da_si_xi', name: '大四喜', category: '花字將類', defaultFaan: 100, description: '東南西北四組全刻子（不另計風刻/三風）' },
  { id: 'xiao_san_yuan', name: '小三元', category: '花字將類', defaultFaan: 30, description: '兩組三元牌刻子加第三種三元牌作眼（不另計三元牌）' },
  { id: 'da_san_yuan', name: '大三元', category: '花字將類', defaultFaan: 60, description: '中發白三組全刻子（不另計三元牌）' },

  // === 胡牌型式 ===
  { id: 'dui_peng', name: '對碰', category: '胡牌型式', defaultFaan: 1, description: '雙碰聽牌（兩對子等碰胡）' },
  { id: 'du_du', name: '獨獨', category: '胡牌型式', defaultFaan: 2, description: '只聽單一種牌（單吊、嵌張中洞、邊張）' },
  { id: 'jia_du', name: '假獨', category: '胡牌型式', defaultFaan: 1, description: '牌形看似多面聽，但實質只有一種聽牌或以邊/嵌/單吊計形' },
  { id: 'zhuang_jia', name: '莊家', category: '胡牌型式', defaultFaan: 1, description: '莊家額外番數 2n+1（初莊n=0計1番，連一莊n=1計3番，依此類推）', isNoteFormula: true },

  // === 胡牌狀態 ===
  { id: 'zi_mo', name: '自摸', category: '胡牌狀態', defaultFaan: 1, description: '自行從牌牆摸入胡牌（三家各付）' },
  { id: 'men_qian_qing', name: '門前清', category: '胡牌狀態', defaultFaan: 3, description: '無上、碰、明槓而食出沖胡牌（暗槓不破門清）' },
  { id: 'men_qing_zi_mo', name: '門清自摸', category: '胡牌狀態', defaultFaan: 8, description: '門前清狀態下自摸共計8番（*指定特殊牌型如嚦咕/十六不搭/十三么僅計自摸+1番）' },
  { id: 'ting_pai', name: '聽牌', category: '胡牌狀態', defaultFaan: 5, description: '宣告報聽後胡牌（宣告後鎖定手牌不可換張）' },
  { id: 'yi_fa', name: '一發 (即食)', category: '胡牌狀態', defaultFaan: 5, description: '宣告聽牌後一巡內食糊（摸下一張自摸或打出前食出沖；中途若有人鳴牌/開槓則解除）' },
  { id: 'tian_di_ting', name: '天/地聽*', category: '胡牌狀態', defaultFaan: 30, description: '起手/第一巡未有人鳴牌前宣告報聽', starred: true },
  { id: 'ban_qiu_ren', name: '半求人', category: '胡牌狀態', defaultFaan: 10, description: '五組全部落地（上/碰，不含明槓），單吊自摸胡牌' },
  { id: 'quan_qiu_ren', name: '全求人', category: '胡牌狀態', defaultFaan: 20, description: '五組全部落地（上/碰，不含明槓），單吊食他人出沖' },

  // === 胡牌時態 ===
  { id: 'gang_mo', name: '槓摸', category: '胡牌時態', defaultFaan: 2, description: '開槓補牌即時自摸（額外+2番）' },
  { id: 'hua_mo', name: '花摸', category: '胡牌時態', defaultFaan: 2, description: '補花即時自摸（額外+2番）' },
  { id: 'qiang_gang', name: '搶槓', category: '胡牌時態', defaultFaan: 5, description: '胡他人加槓之牌' },
  { id: 'hai_di_lao_yue', name: '海底撈月', category: '胡牌時態', defaultFaan: 5, description: '摸牌牆最後一隻牌自摸' },
  { id: 'he_di_lao_yu', name: '河底撈魚', category: '胡牌時態', defaultFaan: 5, description: '胡最後一隻牌打出之出沖' },
  { id: 'shi_zhi_pai_nei', name: '十只牌內', category: '胡牌時態', defaultFaan: 10, description: '全檯打出十隻牌內胡牌（計算包含已上碰的牌）' },
  { id: 'qi_zhi_pai_nei', name: '七只牌內', category: '胡牌時態', defaultFaan: 20, description: '全檯打出七隻牌內胡牌（計算包含已上碰的牌，取代十只牌內）' },
  { id: 'tian_hu', name: '天胡', category: '胡牌時態', defaultFaan: 100, description: '莊家起手補花後即胡牌' },
  { id: 'di_hu', name: '地胡', category: '胡牌時態', defaultFaan: 80, description: '食第一隻莊家打出的牌' },
  { id: 'ren_hu', name: '人胡', category: '胡牌時態', defaultFaan: 80, description: '第一巡內閒家在無上碰槓之情況下自摸' },

  // === 胡牌組合 ===
  { id: 'ping_hu', name: '平胡', category: '胡牌組合', defaultFaan: 5, description: '五組全為順子（不含刻子/槓子）' },
  { id: 'wu_zi_hua_da_ping_hu', name: '無字花大平胡', category: '胡牌組合', defaultFaan: 15, description: '全順子、無字牌、無花牌（取代平胡及無字花）' },
  { id: 'que_yi_men', name: '缺一門', category: '胡牌組合', defaultFaan: 5, description: '只包含兩門數牌（無字牌，備註：斷么九/缺一門加計無字）' },
  { id: 'xiao_wu_men', name: '小五門', category: '胡牌組合', defaultFaan: 8, description: '同時包含萬、筒、索、風牌、三元牌五類（其中至少一類僅作眼）' },
  { id: 'da_wu_men', name: '大五門', category: '胡牌組合', defaultFaan: 15, description: '五組面子剛好涵蓋萬、筒、索、風、三元各一組' },
  { id: 'xiao_qi_men', name: '小七門', category: '胡牌組合', defaultFaan: 10, description: '小五門再集齊四季花（春夏秋冬任一）及植物花（梅蘭菊竹任一），取代小五門' },
  { id: 'da_qi_men', name: '大七門', category: '胡牌組合', defaultFaan: 20, description: '大五門再集齊四季花（春夏秋冬任一）及植物花（梅蘭菊竹任一），取代大五門' },
  { id: 'dui_dui_hu', name: '對對胡', category: '胡牌組合', defaultFaan: 30, description: '五組全為刻子或槓子' },
  { id: 'kan_kan_hu', name: '坎坎胡', category: '胡牌組合', defaultFaan: 120, description: '門前清全暗刻對對胡自摸（五暗刻+對對胡頂級牌型）' },
  { id: 'hun_yi_se', name: '混一色', category: '胡牌組合', defaultFaan: 30, description: '單一門數牌加字牌組成' },
  { id: 'qing_yi_se', name: '清一色', category: '胡牌組合', defaultFaan: 80, description: '全副牌由單一門數牌組成（不含字牌）' },
  { id: 'zi_yi_se', name: '字一色', category: '胡牌組合', defaultFaan: 100, description: '全副牌皆由風牌及三元牌組成' },
  { id: 'duan_yao_jiu', name: '斷么九', category: '胡牌組合', defaultFaan: 5, description: '全副牌不含一、九及任何字牌（備註：加計無字）' },
  { id: 'hun_dai_yao', name: '混帶么', category: '胡牌組合', defaultFaan: 20, description: '每組面子與眼均含一、九或字牌（有字牌及順子）' },
  { id: 'quan_dai_yao', name: '全帶么', category: '胡牌組合', defaultFaan: 40, description: '每組面子與眼均含一或九（無字牌）' },
  { id: 'hua_yao_jiu', name: '花么九', category: '胡牌組合', defaultFaan: 30, description: '混么九（全由一、九與字牌刻子/眼構成，+30番疊加於對對胡上）' },
  { id: 'quan_dai_x', name: '全帶X / 滿庭芳', category: '胡牌組合', defaultFaan: 30, description: '每組面子與眼均包含同一指定數字 X（1至9任一數字）' },
  { id: 'quan_yao_jiu', name: '全么九', category: '胡牌組合', defaultFaan: 100, description: '全副牌只由數牌一與九組成（純么九刻子與眼）' },
  { id: 'quan_jiang_peng', name: '全將碰', category: '胡牌組合', defaultFaan: 100, description: '全副牌只由二、五、八數牌刻子與眼組成' },
  { id: 'li_gu_li_gu', name: '嚦咕嚦咕*', category: '胡牌組合', defaultFaan: 40, description: '八對子牌形單吊胡牌（門清七對+一刻，共17張；不計將眼，可加計四歸一）', starred: true },
  { id: 'li_gu_li_gu_ba_fei', name: '八面聽嚦咕嚦咕*', category: '胡牌組合', defaultFaan: 60, description: '聽牌時為全八對子（含四張同牌作兩對而聽6/4/2面），成刻子胡牌計60番（取代嚦咕40番）', starred: true },
  { id: 'shi_liu_bu_da', name: '十六不搭*', category: '胡牌組合', defaultFaan: 40, description: '門清16張互不相搭之牌加1對眼（可計雜龍及三相逢）', starred: true },
  { id: 'shi_san_yao', name: '十三么*', category: '胡牌組合', defaultFaan: 100, description: '集齊13種么九字牌各一 + 1對眼 + 1組面子（可加計混帶么/全帶么/四歸一）', starred: true },
  { id: 'ji_hu', name: '雞胡', category: '胡牌組合', defaultFaan: 20, description: '備註：只有1番之牌形（莊家/聽牌另計），直接改計20番' },
  { id: 'ya_hu', name: '鴨糊', category: '胡牌組合', defaultFaan: 10, description: '備註：除自摸外只有1番之牌形（莊家/聽牌另計），直接改計10番' },

  // === 組合(順子) ===
  { id: 'lao_shao', name: '老少', category: '組合(順子)', defaultFaan: 2, description: '同花色含一的面子（123順子或111刻/槓）加含九的面子（789順子或999刻/槓），眼不計；同門123+789不與清龍重複' },
  { id: 'za_long_ming', name: '雜龍(明)', category: '組合(順子)', defaultFaan: 5, description: '三門不同花色組成123、456、789三組順子（含落地）' },
  { id: 'za_long_an', name: '雜龍(暗)', category: '組合(順子)', defaultFaan: 10, description: '門前暗手組成三門不同花色123、456、789' },
  { id: 'qing_long_ming', name: '清龍(明)', category: '組合(順子)', defaultFaan: 10, description: '同一門花色組成123、456、789一條龍（含落地）' },
  { id: 'qing_long_an', name: '清龍(暗)', category: '組合(順子)', defaultFaan: 20, description: '門前暗手組成同一門123、456、789一條龍' },
  { id: 'er_xiang_feng', name: '二相逢', category: '組合(順子)', defaultFaan: 2, description: '兩門不同花色同數字順子（手寫加番）' },
  { id: 'san_xiang_feng_ming', name: '三相逢(明)', category: '組合(順子)', defaultFaan: 10, description: '三門不同花色同數字順子（含落地）' },
  { id: 'san_xiang_feng_an', name: '三相逢(暗)', category: '組合(順子)', defaultFaan: 20, description: '門前暗手三門不同花色同數字順子' },
  { id: 'si_tong_shun', name: '四同順', category: '組合(順子)', defaultFaan: 25, description: '四組同數字順子跨花色組合（手寫加番）' },
  { id: 'wu_tong_shun', name: '五同順', category: '組合(順子)', defaultFaan: 60, description: '五組同數字順子跨花色組合（手寫加番）' },

  // === 組合(刻子) ===
  { id: 'ming_gang', name: '明槓', category: '組合(刻子)', defaultFaan: 1, description: '每組明槓/加槓計1番' },
  { id: 'an_gang', name: '暗槓', category: '組合(刻子)', defaultFaan: 2, description: '每組暗槓計2番（手寫改制，另開槓時即時收現金獎5番/家）' },
  { id: 'liang_an_ke', name: '兩暗刻', category: '組合(刻子)', defaultFaan: 5, description: '手牌含兩組暗刻或暗槓' },
  { id: 'san_an_ke', name: '三暗刻', category: '組合(刻子)', defaultFaan: 15, description: '手牌含三組暗刻或暗槓' },
  { id: 'si_an_ke', name: '四暗刻', category: '組合(刻子)', defaultFaan: 30, description: '手牌含四組暗刻或暗槓' },
  { id: 'wu_an_ke', name: '五暗刻', category: '組合(刻子)', defaultFaan: 60, description: '手牌含五組暗刻或暗槓' },
  { id: 'xiao_san_zi_mei', name: '小三姊妹', category: '組合(刻子)', defaultFaan: 10, description: '同花色兩組連號刻子加一對連號眼' },
  { id: 'da_san_zi_mei', name: '大三姊妹', category: '組合(刻子)', defaultFaan: 20, description: '同花色三組連號刻子（如333 444 555萬）' },
  { id: 'xiao_san_xiong_di', name: '小三兄弟', category: '組合(刻子)', defaultFaan: 10, description: '三門不同花色同數字兩組刻子加一對眼' },
  { id: 'da_san_xiong_di', name: '大三兄弟', category: '組合(刻子)', defaultFaan: 20, description: '三門不同花色同數字三組刻子（如5萬5筒5索全刻）' },
  { id: 'xiao_si_zi_mei_xiong_di', name: '小四姊妹/兄弟', category: '組合(刻子)', defaultFaan: 25, description: '同門連四號（三刻一眼）或四組同數字刻/眼組合（手寫加番）' },
  { id: 'da_si_zi_mei_xiong_di', name: '大四姊妹/兄弟', category: '組合(刻子)', defaultFaan: 40, description: '同門連四號四組刻子（手寫加番）' },
  { id: 'xiao_wu_zi_mei_xiong_di', name: '小五姊妹/兄弟', category: '組合(刻子)', defaultFaan: 60, description: '同門連五號（四刻一眼）（手寫加番）' },
  { id: 'da_wu_zi_mei_xiong_di', name: '大五姊妹/兄弟', category: '組合(刻子)', defaultFaan: 80, description: '同門連五號五組全刻（手寫加番）' },
  { id: 'xiao_liu_zi_mei_xiong_di', name: '小六姊妹/兄弟', category: '組合(刻子)', defaultFaan: 110, description: '同門連六號（五刻一眼，全副17張連刻加眼）（手寫加番）' },

  // === 組合(四歸) ===
  { id: 'si_gui_yi_ming', name: '四歸一(明)', category: '組合(四歸)', defaultFaan: 5, description: '四張同牌拆成一刻一順（含明牌，非開槓）' },
  { id: 'si_gui_yi_an', name: '四歸一(暗)', category: '組合(四歸)', defaultFaan: 10, description: '全暗手四張同牌拆成一刻一順（或嚦咕四張暗手）' },
  { id: 'si_gui_san_ming', name: '四歸三(明)', category: '組合(四歸)', defaultFaan: 10, description: '四張同牌拆成兩順加一對眼（含明牌）' },
  { id: 'si_gui_san_an', name: '四歸三(暗)', category: '組合(四歸)', defaultFaan: 20, description: '全暗手四張同牌拆成兩順加一對眼' },
  { id: 'si_gui_si_ming', name: '四歸四(明)', category: '組合(四歸)', defaultFaan: 20, description: '四張同牌全數拆入四組順子（含明牌）' },
  { id: 'si_gui_si_an', name: '四歸四(暗)', category: '組合(四歸)', defaultFaan: 40, description: '全暗手四張同牌全數拆入四組順子' },

  // === 組合(般高) ===
  { id: 'yi_ban_gao', name: '一般高', category: '組合(般高)', defaultFaan: 5, description: '同色同數字順子兩組（例如兩組345萬）' },
  { id: 'shuang_ban_gao', name: '雙般高', category: '組合(般高)', defaultFaan: 15, description: '兩對不同之同色同數字順子（例如兩組123萬+兩組678筒）' },
  { id: 'da_ban_gao', name: '大般高', category: '組合(般高)', defaultFaan: 30, description: '同色同數字順子三組（三連同順）' },
  { id: 'chao_ban_gao', name: '超般高', category: '組合(般高)', defaultFaan: 100, description: '同色同數字順子四組（四連同順）' },

  // === 現金獎 ===
  { id: 'cash_yi_tai_hua', name: '一台花', category: '現金獎', defaultFaan: 5, description: '集齊全四季（春夏秋冬）或全花牌（梅蘭菊竹），需於打牌前且成功補花，每家即時付5番', isCashBonus: true },
  { id: 'cash_an_gang', name: '暗槓現金獎', category: '現金獎', defaultFaan: 5, description: '開暗槓且牌牆有牌可補，每家即時付5番', isCashBonus: true },
  { id: 'cash_gen_da', name: '跟打 / 圍打', category: '現金獎', defaultFaan: 5, description: '生張連續三家同打：第四家跟打則首家賠三家各5番；不能跟打則第四家賠三家各5番', isCashBonus: true },
  { id: 'cash_qi_qiang_yi', name: '七搶一', category: '現金獎', defaultFaan: 30, description: '摸齊七隻花牌搶奪第八花牌者，補牌打出後完結該局，計30番', isCashBonus: true },
  { id: 'cash_ba_xian_guo_hai', name: '八仙過海', category: '現金獎', defaultFaan: 40, description: '一人摸齊全八隻花牌，補牌打出後完結該局，計40番', isCashBonus: true },

  // === 罰則 ===
  { id: 'pen_wang_ji_fan_an_gang', name: '忘記翻暗槓', category: '罰則', defaultFaan: 10, description: '未翻開暗槓牌示眾，每家賠10番', isPenalty: true },
  { id: 'pen_zha_hu', name: '詐胡', category: '罰則', defaultFaan: 30, description: '誤報胡牌，每家賠30番', isPenalty: true },
];

export const SHEET_NOTES: readonly string[] = [
  '除嚦咕嚦咕外，相同組合只計算一次',
  '十六不搭可計雜龍及三相逢',
  '斷么九 / 缺一門加計無字',
  '七只 / 十只牌內計算包含已上碰的牌',
  '全 / 半求人不含明槓',
  '暗槓時若不能補牌則不能數錢',
  '一台花需於打牌前收錢，打牌後或未能補花則不能收錢',
  '七搶一 / 八仙過海出現時補牌後打出後完結該局，若不能補花，則沒有現金獎；花摸另計，若出沖則沒有現金獎',
  '十三么可加計混帶么 / 全帶么 / 明暗四歸一',
  '嚦咕嚦咕不計將眼；可加計明 / 暗四歸一',
  '地胡：食第一隻莊家打出的牌',
  '人胡：第一巡內閒家在無上碰槓之情況下自摸',
  '雞胡：只有1番之牌形；鴨糊：除自摸外只有1番（莊家 / 聽牌另計）',
];

export interface RulesConfig {
  /** Base faan (底番) added to every winning hand payment */
  baseFaan: number;
  /** Whether La / Kick (拉/踢) compounding streaks are active */
  enableLaKick: boolean;
  /** La streak compounding ratio (default 0.5 = +50% of previous accumulated debt per streak win) */
  laMultiplier: number;
  /** No dead wall: draw all the way to the very last tile (user selected!) */
  noDeadWall: boolean;
  /** Instant cash bonuses paid on table immediately */
  enableInstantCash: boolean;
  /** Per-tile Furiten (打過該張禁胡): cannot Ron OR self-draw a specific tile you previously discarded (other waits remain legal) */
  strictFuriten: boolean;
  /** Pre-hand tile swap rule (換牌制): roll die (1-3 => 3 tiles, 4/5/6 => 4/5/6 tiles), random partner, up to 2 swaps */
  enableTileSwap: boolean;
  /** Minimum faan required to win (0 = any valid hand; 1-faan becomes 雞胡/鴨糊) */
  minimumFaan: number;
  /** Custom overrides of any faan rule ID */
  faanOverrides: Record<string, number>;
}

export const DEFAULT_RULES_CONFIG: RulesConfig = {
  baseFaan: 5,
  enableLaKick: true,
  laMultiplier: 0.5,
  noDeadWall: true,
  enableInstantCash: true,
  strictFuriten: true,
  enableTileSwap: true,
  minimumFaan: 0,
  faanOverrides: {},
};

const STORAGE_KEY = 'hk_tw_mahjong_rules_v1';

export function getFaanValue(id: string, config: RulesConfig = DEFAULT_RULES_CONFIG): number {
  if (id in config.faanOverrides) return config.faanOverrides[id]!;
  const def = FAAN_CATALOG.find((r) => r.id === id);
  return def ? def.defaultFaan : 0;
}

export function loadRulesConfig(): RulesConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RULES_CONFIG, faanOverrides: {} };
    const parsed = JSON.parse(raw) as Partial<RulesConfig>;
    return {
      ...DEFAULT_RULES_CONFIG,
      ...parsed,
      faanOverrides: { ...(parsed.faanOverrides ?? {}) },
    };
  } catch {
    return { ...DEFAULT_RULES_CONFIG, faanOverrides: {} };
  }
}

export function saveRulesConfig(config: RulesConfig): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
