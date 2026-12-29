// =========================================================================
// 全站預設分類、看板、標籤與設定（已移除所有示範作品、示範文章與示範留言）
// =========================================================================
(function () {
  'use strict';
  const _mods = (window.IU_MODULES = window.IU_MODULES || {});

const CATEGORIES = ['全部', '票夾', '小卡', '手幅', '貼紙', '明信片', '透卡/杯套', '其他'];

const DEFAULT_SITE_CONFIG = {
  announcement: '',
  announcementEnabled: false,
  uploadsPaused: false,
  eventTitle: '2027 IU WORLD TOUR CONCERT〈A Known Person〉IN KAOHSIUNG & TAIPEI',
  eventDates: [
    '2027-02-13T18:30:00+08:00',
    '2027-02-14T18:30:00+08:00',
    '2027-04-17',
    '2027-04-18'
  ],
  venue: '高雄國家體育場（世運主場館）',
  venueTaipei: '台北場（場館資訊待公告）',
  showSeedWorks: false,
  showSeedPosts: false
};

// 未上傳圖片時的純色中性佔位圖（僅供畫面顯示，不可作為下載圖片）
const EMPTY_IMAGE_PLACEHOLDER = `data:image/svg+xml;utf8,` + encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 420">
    <rect width="600" height="420" fill="#F2E4F5"/>
    <rect x="240" y="138" width="120" height="92" rx="14" fill="none" stroke="#B797BB" stroke-width="5"/>
    <circle cx="276" cy="170" r="10" fill="#B797BB"/>
    <path d="M 252 216 L 288 182 L 314 206 L 330 192 L 348 216 Z" fill="#B797BB"/>
    <text x="300" y="272" text-anchor="middle" fill="#6B5274" font-size="20" font-family="Noto Sans TC, sans-serif" font-weight="600">未上傳圖片</text>
  </svg>
`);

// 已清空所有示範資料（維持匯出結構以相容既有模組）
const SEED_ITEMS = [];

const FORUM_BOARDS = [
  { id: 'all', name: '全部文章', icon: 'layers', color: '#4B3154' },
  { id: 'saved', name: '我的收藏', icon: 'bookmark', color: '#935B90' },
  { id: '應援物討論', name: '應援物討論', icon: 'palette', color: '#935B90' },
  { id: '世運交通住宿', name: '世運交通住宿', icon: 'train-front', color: '#78447D' },
  { id: '台北交通住宿', name: '台北交通住宿', icon: 'train-front', color: '#84508A' },
  { id: '現場認親揪團', name: '現場認親揪團', icon: 'users', color: '#A26C97' },
  { id: '歌單閒聊', name: '歌單閒聊', icon: 'music-2', color: '#6B5274' },
  { id: '新手發問', name: '新手發問', icon: 'help-circle', color: '#5E436A' },
  { id: '票務交流', name: '票務交流', icon: 'ticket', color: '#8A5284' }
];

const HOT_TAGS = ['世運主場館', '台北場', '情人節場', 'A4特殊用紙', '求票避雷', '手燈', '左營高鐵'];

const SEED_FORUM_POSTS = [];

const SEED_FORUM_COMMENTS = {};

  _mods.seedData = { CATEGORIES, DEFAULT_SITE_CONFIG, EMPTY_IMAGE_PLACEHOLDER, SEED_ITEMS, FORUM_BOARDS, HOT_TAGS, SEED_FORUM_POSTS, SEED_FORUM_COMMENTS };
})();
