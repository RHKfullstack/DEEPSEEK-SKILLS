// Owns the quest screen: it only draws core.questStatus and asks core.claimQuest to pay.
// The core decides progress, period resets and rewards; this scene never calculates a reward.
import Phaser from "phaser";
import { core, idx, save, persist } from "../state.js";
import { button, text, toast } from "../ui.js";
import { MID, SCREEN, driftBackdrop, menuBackdrop, sfx } from "./common.js";

const PAGE = 7;
const LAYOUT = SCREEN.tall
  ? { top: 300, step: 116, wordsX: 256, nameY: -34, infoY: 0, buttonX: 566, buttonW: 244, buttonH: 92 }
  : { top: 170, step: 68, wordsX: 444, nameY: -14, infoY: 15, buttonX: 1040, buttonW: 270, buttonH: 64 };
const SCOPE_LABEL = { main: "MAIN", daily: "DAILY", weekly: "WEEKLY", achievements: "ACHIEVEMENT" };

function rewardWords(coreIdx, reward) {
  return Object.entries(reward ?? {})
    .map(([currency, amount]) => `${amount} ${coreIdx.data.currencies.find((c) => c.id === currency)?.name ?? currency}`)
    .join(", ");
}

export class Quest extends Phaser.Scene {
  constructor() {
    super(idx.data.screens.quests);
  }

  create() {
    menuBackdrop(this, "Quests");
    this.page = 0;
    this.rows = [];
    for (let i = 0; i < PAGE; i++) {
      const y = LAYOUT.top + i * LAYOUT.step;
      const name = text(this, LAYOUT.wordsX, y + LAYOUT.nameY, "", SCREEN.tall ? 27 : 24);
      const info = text(this, LAYOUT.wordsX, y + LAYOUT.infoY, "", SCREEN.tall ? 20 : 19);
      const claim = button(this, LAYOUT.buttonX, y, "Claim", () => this.claim(claim), { w: LAYOUT.buttonW, h: LAYOUT.buttonH });
      claim.questId = null;
      this.rows.push({ name, info, claim });
    }
    this.pageWords = text(this, MID, SCREEN.tall ? 1190 : 642, "", 22);
    const total = core.questStatus(idx, save(this), Date.now()).length;
    if (total > PAGE) {
      this.pageWords.setY(SCREEN.tall ? 1190 : 642);
      button(this, MID - 150, SCREEN.tall ? 1190 : 642, "Prev", () => this.turn(-1), { w: 180, h: SCREEN.tall ? 88 : 56 });
      button(this, MID + 150, SCREEN.tall ? 1190 : 642, "Next", () => this.turn(1), { w: 180, h: SCREEN.tall ? 88 : 56 });
    }
    this.refresh();
  }

  claim(claimButton) {
    if (!claimButton.questId) return;
    const reward = core.claimQuest(idx, save(this), claimButton.questId, Date.now());
    if (!reward) return toast(this, "Already claimed or not finished");
    persist(this.registry);
    sfx(this, "coin");
    toast(this, `Claimed: +${rewardWords(idx, reward)}`);
    this.refresh();
  }

  turn(delta) {
    const total = core.questStatus(idx, save(this), Date.now()).length;
    const pages = Math.max(1, Math.ceil(total / PAGE));
    this.page = Math.max(0, Math.min(pages - 1, this.page + delta));
    this.refresh();
  }

  refresh() {
    const all = core.questStatus(idx, save(this), Date.now());
    const pages = Math.max(1, Math.ceil(all.length / PAGE));
    this.page = Math.min(this.page, pages - 1);
    this.rows.forEach((row, i) => {
      const q = all[this.page * PAGE + i];
      if (!q) {
        row.name.setVisible(false);
        row.info.setVisible(false);
        row.claim.setVisible(false);
        row.claim.setDisabled(true);
        row.claim.questId = null;
        return;
      }
      row.name.setVisible(true).setText(`[${SCOPE_LABEL[q.scope] ?? q.scope.toUpperCase()}] ${q.name}`);
      row.info.setVisible(true).setText(`Progress ${q.progress}/${q.count}   Reward ${rewardWords(idx, q.reward)}`);
      row.claim.questId = q.id;
      row.claim.setVisible(true);
      row.claim.setCaption(q.claimed ? "Claimed" : q.claimable ? "Claim" : "In progress");
      row.claim.setDisabled(!q.claimable);
    });
    if (this.pageWords) this.pageWords.setText(pages > 1 ? `Page ${this.page + 1} / ${pages}` : "");
  }

  update(_t, delta) {
    driftBackdrop(this, delta);
  }
}
