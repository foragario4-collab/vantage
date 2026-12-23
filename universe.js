// Vantage – Werte, die der Markt-Scanner zusätzlich zu US-Aktien (SEC-Liste) und Coins (Binance) prüft
const words = (s) => s.trim().split(/\s+/);
const sfx = (s, x) => words(s).map((t) => t + x);

const EU = [
  // Deutschland (DAX, MDAX, SDAX/TecDAX-Auswahl)
  ...sfx(`ADS AIR ALV BAS BAYN BEI BMW BNR CBK CON DTG DBK DB1 DHL DTE EOAN FRE FME G1A HNR1 HEI HEN3 IFX MBG MRK MTX MUV2
    PAH3 QIA RHM RWE SAP SRT3 SIE ENR SHL SY1 VOW3 VNA ZAL AIXA BC8 BOSS DHER EVK EVT FNTN FRA G24 GBF GXI HAG HFG HOT
    JEN KBX KGX KRN LEG LHA LXS NDA NEM NDX1 PUM RAA RDC RRTL SDF SMHN SZG TEG TKA TLX TMV TUI1 UTDI WAF WCH`, '.DE'),
  // Österreich (ATX)
  ...sfx('ANDR BG CAI DOC EBS EVN LNZ OMV POST RBI SBO TKA UQA VER VIG VOE WIE STR PAL FLU', '.VI'),
  // Frankreich
  ...sfx(`AC ACA AI AIR ALO BN BNP CA CAP CS DG DSY EDEN EL EN ENGI ERF GLE HO KER LR MC ML OR ORA PUB RI RMS RNO SAF
    SAN SGO SU SW TEP TTE VIE VIV`, '.PA'),
  // Niederlande
  ...sfx('ABN AD ADYEN AGN AKZA ASM ASML ASRNL BESI DSFIR EXO HEIA IMCD INGA KPN MT NN PHIA PRX RAND REN UMG UNA WKL', '.AS'),
  // Italien
  ...sfx('A2A AMP AZM BAMI BMED BMPS BPE CPR ENEL ENI FBK G IP ISP LDO MB MONC NEXI PRY PST RACE REC SRG STLAM STMMI TEN TIT TRN UCG UNI', '.MI'),
  // Spanien
  ...sfx('ACS AENA AMS ANA BBVA BKT CABK ELE ENG FER GRF IAG IBE IDR ITX MAP MRL NTGY RED REP SAB SAN TEF', '.MC'),
  // Schweiz
  ...sfx('ABBN ALC CFR GEBN GIVN HOLN KNIN LOGN LONN NESN NOVN PGHN ROG SCMN SIKA SLHN SREN UBSG ZURN', '.SW'),
  // Großbritannien
  ...sfx(`AAL ABF ADM AHT ANTO AV AZN BA BARC BATS BP BT-A CCH CNA CPG CRDA DGE EXPN FRES GLEN GSK HLMA HSBA IAG IHG III IMB
    INF ITRK JD KGF LGEN LLOY LSEG MKS MNDI NG NWG NXT PRU PSON REL RIO RKT RR SBRY SGE SHEL SMIN SN SSE STAN SVT TSCO ULVR UU VOD WPP`, '.L'),
  // Skandinavien
  ...sfx('CARL-B COLO-B DANSKE DSV GMAB MAERSK-B NOVO-B NSIS-B ORSTED PNDORA TRYG VWS', '.CO'),
  ...sfx('ABB ALFA ASSA-B ATCO-A AZN BOL ELUX-B ERIC-B ESSITY-B EVO HEXA-B HM-B INVE-B NDA-SE SAAB-B SAND SEB-A SHB-A SKF-B SWED-A TEL2-B TELIA VOLV-B', '.ST'),
];

const ETF = words(`SPY QQQ IWM DIA VTI VOO VEA VWO EFA EEM EWG EWQ EWU EWJ EWZ EWY EWT EWA EWC FXI KWEB MCHI INDA TUR EZU VGK
  XLK XLF XLE XLV XLI XLP XLY XLU XLB XLRE XLC SMH SOXX IGV HACK CIBR BOTZ ARKK ARKG ICLN TAN LIT URA REMX XBI IBB KRE KBE
  XHB ITB XRT XOP OIH GDX GDXJ SIL COPX JETS ITA PAVE VNQ SCHD VYM DVY USMV MTUM QUAL VLUE TLT IEF SHY LQD HYG JNK EMB TIP
  AGG BND GLD SLV PPLT PALL USO BNO UNG DBC DBA CPER UUP FXE FXY IBIT ETHA`);

const FX = {
  'EURUSD=X': 'EUR/USD', 'GBPUSD=X': 'GBP/USD', 'JPY=X': 'USD/JPY', 'CHF=X': 'USD/CHF', 'CAD=X': 'USD/CAD', 'AUDUSD=X': 'AUD/USD',
  'NZDUSD=X': 'NZD/USD', 'EURGBP=X': 'EUR/GBP', 'EURJPY=X': 'EUR/JPY', 'EURCHF=X': 'EUR/CHF', 'EURAUD=X': 'EUR/AUD',
  'EURCAD=X': 'EUR/CAD', 'EURNZD=X': 'EUR/NZD', 'GBPJPY=X': 'GBP/JPY', 'GBPCHF=X': 'GBP/CHF', 'GBPAUD=X': 'GBP/AUD',
  'GBPCAD=X': 'GBP/CAD', 'AUDJPY=X': 'AUD/JPY', 'AUDCAD=X': 'AUD/CAD', 'AUDNZD=X': 'AUD/NZD', 'CADJPY=X': 'CAD/JPY',
  'CHFJPY=X': 'CHF/JPY', 'NZDJPY=X': 'NZD/JPY', 'SEK=X': 'USD/SEK', 'NOK=X': 'USD/NOK', 'PLN=X': 'USD/PLN', 'MXN=X': 'USD/MXN',
  'ZAR=X': 'USD/ZAR', 'EURPLN=X': 'EUR/PLN', 'EURSEK=X': 'EUR/SEK', 'EURNOK=X': 'EUR/NOK',
};
const COMM = {
  'GC=F': 'Gold', 'SI=F': 'Silber', 'PL=F': 'Platin', 'PA=F': 'Palladium', 'HG=F': 'Kupfer', 'CL=F': 'Rohöl WTI', 'BZ=F': 'Rohöl Brent',
  'NG=F': 'Erdgas', 'RB=F': 'Benzin', 'HO=F': 'Heizöl', 'ZC=F': 'Mais', 'ZW=F': 'Weizen', 'ZS=F': 'Sojabohnen', 'KC=F': 'Kaffee',
  'CC=F': 'Kakao', 'SB=F': 'Zucker', 'CT=F': 'Baumwolle', 'OJ=F': 'Orangensaft', 'LE=F': 'Lebendrind', 'HE=F': 'Mageres Schwein',
};
const INDEX = {
  '^GSPC': 'S&P 500', '^NDX': 'Nasdaq 100', '^DJI': 'Dow Jones', '^RUT': 'Russell 2000', '^GDAXI': 'DAX', '^MDAXI': 'MDAX',
  '^ATX': 'ATX', '^STOXX50E': 'Euro Stoxx 50', '^FCHI': 'CAC 40', '^FTSE': 'FTSE 100', '^SSMI': 'SMI', '^AEX': 'AEX',
  '^IBEX': 'IBEX 35', 'FTSEMIB.MI': 'FTSE MIB', '^N225': 'Nikkei 225', '^HSI': 'Hang Seng', '^AXJO': 'ASX 200',
  '^KS11': 'KOSPI', '^BSESN': 'Sensex', '^BVSP': 'Bovespa',
};

// Falls die SEC-Liste nicht erreichbar ist
const US_FALLBACK = words(`AAPL MSFT NVDA GOOGL AMZN META AVGO TSLA LLY JPM V MA UNH XOM COST HD PG JNJ ORCL NFLX BAC ABBV CRM KO CVX
  MRK AMD PEP TMO LIN ADBE WMT CSCO ACN MCD ABT GE IBM QCOM TXN INTU CAT AMGN DIS VZ PFE NOW UBER GS MS ISRG SPGI AXP RTX BKNG
  T LOW HON PLTR NEE BLK SCHW TJX C BA MU LRCX KLAC AMAT ANET PANW CRWD SNOW SHOP COIN MSTR HOOD SOFI PYPL SQ ROKU INTC F GM NKE SBUX`);

const map = (o, cls) => Object.keys(o).map((symbol) => ({ symbol, name: o[symbol], cls }));
module.exports = {
  macro: [...map(INDEX, 'index'), ...map(COMM, 'comm'), ...map(FX, 'fx')],
  etf: ETF.map((symbol) => ({ symbol, cls: 'etf' })),
  eu: [...new Set(EU)].map((symbol) => ({ symbol, cls: 'stock' })),
  usFallback: US_FALLBACK.map((symbol) => ({ symbol, cls: 'stock' })),
};
