/**
 * 登録ガイド（docs/14 §C-5）。保存後に、保存先サービスでの登録手順を案内する。
 *
 * - 内容は各サービスの公式ページで確認できたことだけを書く（確認日 2026-12-10、出典は各項目の `source`）
 * - リンクは一般の入口 URL。利用者の ID・ログイン名を URL に入れない
 * - 確認できなかった手順は書かず、「画面の案内に従う」とする
 */
import type { FileFormat, Platform } from "@/lib/download/profiles";

export interface RegistrationGuide {
  platform: Platform;
  /** 「登録画面を開く」の行き先（一般の入口）。 */
  url: string;
  linkLabel: string;
  /** 3〜5 手順。 */
  steps: string[];
  /** 名前の決まり。 */
  naming: string;
  /** 審査・反映待ち。 */
  review: string;
  /** 使える条件など、1 行の補足。 */
  note?: string;
  /** 出典（公式ページ）。 */
  source: string;
}

export const GUIDE_CHECKED_AT = "2026-12-10";

const fileWord = (format: FileFormat) => (format === "gif" ? "GIF" : "PNG");

export function registrationGuide(platform: Platform, format: FileFormat): RegistrationGuide {
  const f = fileWord(format);
  switch (platform) {
    case "twitch":
      return {
        platform,
        url: "https://dashboard.twitch.tv/",
        linkLabel: "クリエイターダッシュボードを開く",
        steps: [
          "クリエイターダッシュボードの左メニューで「視聴者特典（Viewer Rewards）」→「エモート」を開く。",
          format === "gif"
            ? "アニメーションエモートの枠で追加を押し、「自動リサイズ」をオフにする。"
            : "入れたい Tier の「＋」を押し、「自動リサイズ」をオフにする。",
          `保存した ${f} を、28px・56px・112px の枠にそれぞれ入れる（3 枚とも必要）。`,
          "エモート名（コード）を入力してアップロードする。",
        ],
        naming: "エモート名は「チャンネルのプレフィックス + 入力したコード」になります（例: プレフィックス + Love）。",
        review: "アップロード後、審査が終わるまで「承認待ち」になります。条件を満たすパートナー・アフィリエイトは即時反映です。",
        note: "Twitch のエモート枠は、アフィリエイト・パートナーなど収益化済みの配信者向けです。まだの方は 7TV / BTTV / FFZ なら同じエモートを使えます（保存先を切り替えて保存）。",
        source: "https://help.twitch.tv/s/article/subscriber-emote-guide",
      };
    case "discord":
      return {
        platform,
        url: "https://discord.com/channels/@me",
        linkLabel: "Discord を開く",
        steps: [
          "絵文字を追加したいサーバーを開き、サーバー名の横のメニューから「サーバー設定」を開く。",
          "「絵文字」タブで「絵文字をアップロード」を押す。",
          `保存した ${f} を 1 枚選ぶ（いちばん大きい 128px がおすすめ）。`,
          "名前を確認して完了。",
        ],
        naming: "名前は 2 文字以上、英数字とアンダースコア（_）だけが使えます。",
        review: "審査はなく、すぐ使えます。追加にはサーバーの所有者か「エクスプレッションの作成」権限が必要です。",
        source: "https://support.discord.com/hc/en-us/articles/360036479811-How-to-Add-Custom-Emojis-on-Discord",
      };
    case "7tv":
      return {
        platform,
        url: "https://7tv.app/",
        linkLabel: "7TV を開く",
        steps: [
          "7TV にログインし、右上の「Upload」を押す。",
          `保存した ${f} を 1 枚入れる（いちばん大きい 128px。小さいサイズは 7TV が自動で作ります）。`,
          "Name（チャットで打つ名前）を入力し、公開範囲（Public / Private）を選ぶ。",
          "規約に同意して「Upload」を押す。",
        ],
        naming: "Name がそのままチャットで打つ文字になります。あとから変更できます。",
        review: "Public で出すと審査待ちになり、承認までは検索に出ません（自分のチャンネルに追加すれば使えます）。審査待ちは同時に 10 個までです。",
        source: "https://help.7tv.app/en/articles/11069712-how-to-upload-an-emote-to-7tv",
      };
    case "ffz":
      return {
        platform,
        url: "https://www.frankerfacez.com/emoticons/submit",
        linkLabel: "FFZ の投稿ページを開く",
        steps: [
          "投稿ページで「Connect with Twitch」を押してログインする。",
          "ガイドラインを確認する。",
          `保存した ${f} をアップロードする（32px・64px・128px）。`,
          "名前などの情報を入力し、内容を確認して投稿する。",
        ],
        naming: "「The」「Hey」のような普通の単語は名前にできません。チャンネル名などの接頭辞を付けると安全です（例: ffzHey）。",
        review: "承認まで数日かかることがあります。",
        source: "https://www.frankerfacez.com/emoticons/submit",
      };
    case "bttv":
      return {
        platform,
        url: "https://betterttv.com/dashboard/emotes/upload",
        linkLabel: "BTTV のアップロード画面を開く",
        steps: [
          "アップロード画面を開き、Twitch でログインする。",
          `保存した ${f} を選ぶ（いちばん大きい 112px がおすすめ）。`,
          "画面の案内に従って名前を入力し、アップロードする。",
        ],
        naming: "名前の決まりは、アップロード画面の案内に従ってください。",
        review: "審査や反映の待ち時間は、アップロード画面の案内を確認してください。",
        note: "BTTV の画面はログインが必要なため、このガイドは入口の案内だけです。",
        source: "https://betterttv.com/dashboard/emotes/upload",
      };
  }
}
