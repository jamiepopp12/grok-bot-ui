// Roster portraits. Every bot except popp-bot (own idle.png look) and snake (no Grok Bot agent)
// uses the real Grok Bot app avatar, copied byte-for-byte as grok-avatar.<real format>.
// scripts/check-portraits.mjs verifies the files against the agents' avatar.png at build time.
import popp from "../../assets/characters/popp-bot/idle.png";
import p_snake from "../../assets/characters/snake/avatar.gif";
import g_supreme_leader from "../../assets/characters/supreme-leader/grok-avatar.jpg";
import g_abe from "../../assets/characters/abe/grok-avatar.png";
import g_apu from "../../assets/characters/apu/grok-avatar.jpg";
import g_bambu from "../../assets/characters/bambu/grok-avatar.png";
import g_bart from "../../assets/characters/bart/grok-avatar.gif";
import g_betsy from "../../assets/characters/betsy/grok-avatar.png";
import g_bj from "../../assets/characters/bj/grok-avatar.png";
import g_bogo from "../../assets/characters/bogo/grok-avatar.png";
import g_cad_crowd from "../../assets/characters/cad-crowd/grok-avatar.png";
import g_carl from "../../assets/characters/carl/grok-avatar.png";
import g_chief_wiggum from "../../assets/characters/chief-wiggum/grok-avatar.png";
import g_comic_book_guy from "../../assets/characters/comic-book-guy/grok-avatar.gif";
import g_day_trading from "../../assets/characters/day-trading/grok-avatar.png";
import g_duffman from "../../assets/characters/duffman/grok-avatar.gif";
import g_edna from "../../assets/characters/edna/grok-avatar.png";
import g_elizabeth from "../../assets/characters/elizabeth/grok-avatar.gif";
import g_fiverr from "../../assets/characters/fiverr/grok-avatar.png";
import g_freelancer from "../../assets/characters/freelancer/grok-avatar.jpg";
import g_frink from "../../assets/characters/frink/grok-avatar.png";
import g_grim_reaper from "../../assets/characters/grim-reaper/grok-avatar.png";
import g_hibbert from "../../assets/characters/hibbert/grok-avatar.png";
import g_homer from "../../assets/characters/homer/grok-avatar.gif";
import g_hotmail from "../../assets/characters/hotmail/grok-avatar.png";
import g_jesusquest from "../../assets/characters/jesusquest/grok-avatar.jpg";
import g_kent from "../../assets/characters/kent/grok-avatar.png";
import g_kirk from "../../assets/characters/kirk/grok-avatar.png";
import g_krusty from "../../assets/characters/krusty/grok-avatar.png";
import g_linkedin from "../../assets/characters/linkedin/grok-avatar.jpg";
import g_lionel from "../../assets/characters/lionel/grok-avatar.gif";
import g_lisa from "../../assets/characters/lisa/grok-avatar.jpg";
import g_lovejoy from "../../assets/characters/lovejoy/grok-avatar.gif";
import g_luigi from "../../assets/characters/luigi/grok-avatar.gif";
import g_maggie from "../../assets/characters/maggie/grok-avatar.gif";
import g_marge from "../../assets/characters/marge/grok-avatar.gif";
import g_martin from "../../assets/characters/martin/grok-avatar.png";
import g_mickey from "../../assets/characters/mickey/grok-avatar.jpg";
import g_moe from "../../assets/characters/moe/grok-avatar.png";
import g_mr_burns from "../../assets/characters/mr-burns/grok-avatar.png";
import g_disney from "../../assets/characters/disney/grok-avatar.png";
import g_ned from "../../assets/characters/ned/grok-avatar.png";
import g_otto from "../../assets/characters/otto/grok-avatar.png";
import g_park_scout from "../../assets/characters/park-scout/grok-avatar.png";
import g_patty from "../../assets/characters/patty/grok-avatar.gif";
import g_popp_consulting from "../../assets/characters/popp-consulting/grok-avatar.jpg";
import g_popp_custom from "../../assets/characters/popp-custom/grok-avatar.jpg";
import g_popp_industries from "../../assets/characters/popp-industries/grok-avatar.png";
import g_quimby from "../../assets/characters/quimby/grok-avatar.png";
import g_sideshow_bob from "../../assets/characters/sideshow-bob/grok-avatar.png";
import g_skinner from "../../assets/characters/skinner/grok-avatar.png";
import g_smithers from "../../assets/characters/smithers/grok-avatar.gif";
import g_thinker from "../../assets/characters/thinker/grok-avatar.png";
import g_troy from "../../assets/characters/troy/grok-avatar.jpg";
import g_upwork from "../../assets/characters/upwork/grok-avatar.png";
import g_willie from "../../assets/characters/willie/grok-avatar.gif";
import g_claude from "../../assets/characters/claude/grok-avatar.png";
import g_gemini from "../../assets/characters/gemini/grok-avatar.png";
import g_amazon from "../../assets/characters/amazon/grok-avatar.png";
import g_home_assistant from "../../assets/characters/home-assistant/grok-avatar.png";
import g_ring from "../../assets/characters/ring/grok-avatar.png";
import g_fat_tony from "../../assets/characters/fat-tony/grok-avatar.png";

export const PORTRAITS: Record<string, string> = {
  "popp-bot": popp,
  "snake": p_snake,
  "supreme-leader": g_supreme_leader,
  "abe": g_abe,
  "apu": g_apu,
  "bambu": g_bambu,
  "bart": g_bart,
  "betsy": g_betsy,
  "bj": g_bj,
  "bogo": g_bogo,
  "cad-crowd": g_cad_crowd,
  "carl": g_carl,
  "chief-wiggum": g_chief_wiggum,
  "comic-book-guy": g_comic_book_guy,
  "day-trading": g_day_trading,
  "duffman": g_duffman,
  "edna": g_edna,
  "elizabeth": g_elizabeth,
  "fiverr": g_fiverr,
  "freelancer": g_freelancer,
  "frink": g_frink,
  "grim-reaper": g_grim_reaper,
  "hibbert": g_hibbert,
  "homer": g_homer,
  "hotmail": g_hotmail,
  "jesusquest": g_jesusquest,
  "kent": g_kent,
  "kirk": g_kirk,
  "krusty": g_krusty,
  "linkedin": g_linkedin,
  "lionel": g_lionel,
  "lisa": g_lisa,
  "lovejoy": g_lovejoy,
  "luigi": g_luigi,
  "maggie": g_maggie,
  "marge": g_marge,
  "martin": g_martin,
  "mickey": g_mickey,
  "moe": g_moe,
  "mr-burns": g_mr_burns,
  "disney": g_disney,
  "ned": g_ned,
  "otto": g_otto,
  "park-scout": g_park_scout,
  "patty": g_patty,
  "popp-consulting": g_popp_consulting,
  "popp-custom": g_popp_custom,
  "popp-industries": g_popp_industries,
  "quimby": g_quimby,
  "sideshow-bob": g_sideshow_bob,
  "skinner": g_skinner,
  "smithers": g_smithers,
  "thinker": g_thinker,
  "troy": g_troy,
  "upwork": g_upwork,
  "willie": g_willie,
  "claude": g_claude,
  "gemini": g_gemini,
  "amazon": g_amazon,
  "home-assistant": g_home_assistant,
  "ring": g_ring,
  "fat-tony": g_fat_tony,
};
