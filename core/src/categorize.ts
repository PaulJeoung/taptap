import type { Category, MerchantRule } from './types'

export const UNCATEGORIZED = 'uncategorized'

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'mart', name: '마트·장보기', color: '#2a78d6', icon: 'pi pi-shopping-cart', budget: 0, sort: 1 },
  { id: 'online', name: '온라인쇼핑', color: '#eb6834', icon: 'pi pi-box', budget: 0, sort: 2 },
  { id: 'delivery', name: '배달', color: '#1baf7a', icon: 'pi pi-send', budget: 0, sort: 3 },
  { id: 'food', name: '외식·카페', color: '#e87ba4', icon: 'pi pi-face-smile', budget: 0, sort: 4 },
  { id: 'convenience', name: '편의점', color: '#8fb33c', icon: 'pi pi-shop', budget: 0, sort: 5 },
  { id: 'dept', name: '백화점·쇼핑', color: '#eda100', icon: 'pi pi-shopping-bag', budget: 0, sort: 6 },
  { id: 'living', name: '생활·잡화', color: '#7a6fd0', icon: 'pi pi-home', budget: 0, sort: 7 },
  { id: 'medical', name: '의료·약국', color: '#e34948', icon: 'pi pi-heart', budget: 0, sort: 8 },
  { id: 'transport', name: '교통·주유', color: '#3aa0b8', icon: 'pi pi-car', budget: 0, sort: 9 },
  { id: 'subscription', name: '구독·정기결제', color: '#6250d6', icon: 'pi pi-replay', budget: 0, sort: 10 },
  { id: 'education', name: '교육', color: '#008300', icon: 'pi pi-book', budget: 0, sort: 11 },
  { id: 'kids', name: '육아', color: '#f08bb8', icon: 'pi pi-star', budget: 0, sort: 12 },
  { id: 'culture', name: '문화·여가', color: '#b0703c', icon: 'pi pi-ticket', budget: 0, sort: 13 },
  { id: 'travel', name: '여행·숙박', color: '#2f8f6f', icon: 'pi pi-globe', budget: 0, sort: 14 },
  { id: 'utility', name: '공과금·통신', color: '#5f5e5a', icon: 'pi pi-bolt', budget: 0, sort: 15 },
  { id: 'etc', name: '상품권·기타', color: '#a8a59a', icon: 'pi pi-gift', budget: 0, sort: 16 },
  { id: UNCATEGORIZED, name: '미분류', color: '#c8c6bd', icon: 'pi pi-question-circle', budget: 0, sort: 99 },
]

/** 기본 키워드 (공백 무시·대소문자 무시 contains 매칭). 길이가 긴(구체적인) 키워드가 우선 */
const KEYWORDS: Record<string, string[]> = {
  delivery: ['쿠팡이츠', '배달의민족', '배민', '우아한형제들', '요기요', '위대한상상', '땡겨요'],
  subscription: [
    '와우멤버십', '넷플릭스', 'NETFLIX', '유튜브', 'YOUTUBE', '구글페이먼트', 'GOOGLE', '애플코리아', 'APPLE.COM',
    '디즈니', '티빙', '웨이브', '왓챠', '멜론', '지니뮤직', '스포티파이', 'SPOTIFY', '쿠팡플레이', '네이버플러스',
    '밀리의서재', '리디', 'OPENAI', 'CHATGPT', 'ANTHROPIC', 'CLAUDE.AI',
  ],
  online: [
    '쿠팡', '네이버페이', '11번가', '십일번가', '지마켓', 'G마켓', '옥션', 'SSG.COM', '에스에스지닷컴', '컬리', '오아시스',
    '무신사', '29CM', '오늘의집', '알리익스프레스', 'ALIEXPRESS', '테무', 'TEMU', '카카오페이', '토스페이먼츠', '위메프',
    '티몬', '인터파크', 'AMAZON', '아마존', '당근',
  ],
  mart: ['이마트', '홈플러스', '롯데마트', '코스트코', '트레이더스', '더프레시', 'GS수퍼', '하나로마트', '농협하나로', '노브랜드', '식자재', '정육', '청과', '반찬', '수퍼마켓', '슈퍼마켓'],
  convenience: ['CU(씨유)', '씨유', 'GS25', '지에스25', '세븐일레븐', '코리아세븐', '이마트24', '미니스톱'],
  dept: ['백화점', 'AKPLAZA', 'AK플라자', '롯데쇼핑', '신세계', '현대백화점', '갤러리아', '아울렛', '스타필드', '롯데몰', '타임빌라스', '더현대', '유니클로', 'ZARA', '탑텐'],
  food: [
    '휴게소', '휴게', '칼국수', '김밥', '식당', '국밥', '치킨', '피자', '버거', '맥도날드', '롯데리아', '맘스터치', '스타벅스',
    '투썸', '이디야', '메가엠지씨', '메가커피', '컴포즈', '빽다방', '파리바게뜨', '뚜레쥬르', '베이커리', '카페', '커피', '분식',
    '갈비', '냉면', '횟집', '초밥', '스시', '라멘', '짬뽕', '반점', '떡볶이', '족발', '보쌈', '순대', '설렁탕', '해장국',
    '샤브', '돈까스', '돈가스', '우동', '쌀국수', '브런치', '다이닝', '주점', '포차', '호프', '배스킨', '던킨', '공차',
  ],
  living: ['다이소', '올리브영', '이케아', 'IKEA', '모던하우스', '세탁', '철물', '꽃집', '플라워'],
  medical: ['의원', '병원', '약국', '치과', '한의원', '소아과', '소아청소년과', '산부인과', '안과', '피부과', '정형외과', '내과', '이비인후과', '의학과', '메디컬'],
  transport: [
    '철도공사', '코레일', 'KORAIL', 'KTX', 'SRT', '에스알', '고속버스', '시외버스', '택시', '카카오T', '카카오모빌리티', '티머니',
    '주유소', '주유', 'SK에너지', 'GS칼텍스', 'S-OIL', '에쓰오일', '현대오일뱅크', '하이패스', '주차', '대한항공', '아시아나',
    '제주항공', '진에어', '티웨이',
  ],
  education: ['학원', '교육', '학습지', '어학', '서점', '교보문고', '영풍문고', '알라딘', '예스24', 'YES24'],
  kids: ['키즈카페', '키즈', '유아', '베이비', '장난감', '토이저러스', '기저귀'],
  culture: ['CGV', '메가박스', '롯데시네마', '영화', '공연', '티켓', '볼링', '노래', 'PC방', '피씨방', '헬스', '피트니스', '필라테스', '요가', '골프', '수영', '테마파크', '에버랜드', '롯데월드'],
  travel: ['호텔', '모텔', '리조트', '펜션', '야놀자', '여기어때', '에어비앤비', 'AIRBNB', '아고다', 'AGODA', 'BOOKING', '트립닷컴', '콘도', '면세'],
  utility: ['SK텔레콤', 'SKT', 'KT', '케이티', 'LG유플러스', '엘지유플러스', '한국전력', '한전', '도시가스', '수도', '관리비', '보험', '렌탈', '코웨이', '정수기'],
  etc: ['상품권', '기프트'],
}

/** 같은 길이에서 분류 우선순위를 바꿔야 하는 키워드 */
const PRIORITY_BOOST: Record<string, number> = {
  와우멤버십: 50, // 쿠팡(와우 멤버십) → 구독 (쿠팡보다 우선)
  쿠팡이츠: 50,
  쿠팡플레이: 50,
  이마트24: 50,
  키즈카페: 50,
}

export function defaultRules(): MerchantRule[] {
  const rules: MerchantRule[] = []
  for (const [category_id, words] of Object.entries(KEYWORDS)) {
    for (const w of words) {
      rules.push({
        id: `d_${category_id}_${matchKey(w)}`,
        pattern: w,
        match: 'contains',
        category_id,
        priority: PRIORITY_BOOST[w] ?? 0,
        source: 'default',
      })
    }
  }
  return rules
}

/** 가맹점명 표시용 정규화: 법인 표기 제거·공백 정리 */
export function normalizeMerchant(name: string): string {
  return name
    .replace(/\(주\)|㈜|\(유\)|주식회사|유한회사|유한책임회사/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 매칭용 키: 공백 제거 + 대문자 */
export function matchKey(s: string): string {
  return s.replace(/\s+/g, '').toUpperCase()
}

/** 규칙 적용 순서: 사용자 > 정확일치 > 우선순위 > 키워드 길이 */
export function sortRules(rules: MerchantRule[]): MerchantRule[] {
  return [...rules].sort((a, b) => {
    if (a.source !== b.source) return a.source === 'user' ? -1 : 1
    if (a.match !== b.match) return a.match === 'exact' ? -1 : 1
    if (a.priority !== b.priority) return b.priority - a.priority
    return matchKey(b.pattern).length - matchKey(a.pattern).length
  })
}

export function categorize(merchantRaw: string, sortedRules: MerchantRule[]): string {
  const raw = matchKey(merchantRaw)
  const norm = matchKey(normalizeMerchant(merchantRaw))
  for (const r of sortedRules) {
    const p = matchKey(r.pattern)
    if (!p) continue
    if (r.match === 'exact' ? norm === p || raw === p : raw.includes(p) || norm.includes(p)) return r.category_id
  }
  return UNCATEGORIZED
}
