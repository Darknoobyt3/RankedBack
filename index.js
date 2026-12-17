require("dotenv").config();
const express = require("express");
const Console = require("./ConsoleUtils");
const CryptoUtils = require("./CryptoUtils");
const SharedUtils = require("./SharedUtils");

const {
  BackendUtils,
  UserModel,
  UserController,
  RoundController,
  BattlePassController,
  EconomyController,
  AnalyticsController,
  FriendsController,
  NewsController,
  MissionsController,
  TournamentXController,
  MatchmakingController,
  TournamentController,
  SocialController,
  EventsController,
  authenticate,
  errorControll,
  sendShared,
  OnlineCheck,
  VerifyPhoton
} = require("./BackendUtils");

const app = express();
app.set("trust proxy", 1);
const Title = "Stumble Peak Backend " + process.env.version;
const PORT = process.env.PORT || 8080;

app.use(express.json());
app.use(authenticate);

// Diagnose: jede Anfrage, auf die der Server mit 404 antwortet, einmal ins Log schreiben
const seen404Resp = new Set();
app.use((req, res, next) => {
  res.on("finish", () => {
    if (res.statusCode !== 404) return;
    const key = req.method + " " + req.path;
    if (seen404Resp.has(key)) return;
    seen404Resp.add(key);
    console.log("[404-Antwort]", key, "| Body:", JSON.stringify(req.body || {}).slice(0, 160));
  });
  next();
});

// Diagnose: zeigt, welche Anfragen das Spiel beim Ausruesten von Skins & Co. schickt
app.use((req, res, next) => {
  if (/cosmetic|equip|skin|loadout|avatar|profile/i.test(req.path)) {
    console.log("[Req]", req.method, req.path, JSON.stringify(req.body || {}).slice(0, 300));
  }
  next();
});

app.all("/photon/auth", VerifyPhoton);
app.get("/onlinecheck", OnlineCheck);

app.get("/matchmaking/filter", MatchmakingController.getMatchmakingFilter);

app.post('/user/login', UserController.login);
app.get('/user/config', sendShared);
app.get('/usersettings', UserController.getSettings);
app.post('/user/updateusername', UserController.updateUsername);
app.get('/user/deleteaccount', UserController.deleteAccount);
app.post('/user/linkplatform', UserController.linkPlatform);
app.post('/user/unlinkplatform', UserController.unlinkPlatform);
app.get("/shared/:version/:type", sendShared);
app.post('/user/profile', UserController.getProfile);
app.post('/user-equipped-cosmetics/update', UserController.updateCosmetics);
app.post('/user/cosmetics/addskin', UserController.addSkin);
app.post('/user/cosmetics/setequipped', UserController.setEquippedCosmetic);
app.post('/friends/request/accept', FriendsController.add);
app.delete('/friends/:UserId', FriendsController.remove);
app.get('/friends', FriendsController.list);
app.post('/friends/search', FriendsController.search);
app.post('/friends/request', FriendsController.request);
app.post('/friends/accept', FriendsController.accept);
app.post('/friends/request/decline', FriendsController.reject);
app.post('/friends/cancel', FriendsController.cancel);
app.get('/friends/request', FriendsController.pending);
app.get('/social/interactions', SocialController.getInteractions);
app.get('//social/interactions', SocialController.getInteractions);
app.get('/round/finish/:round', RoundController.finishRound);
app.get('/round/finishv2/:round', RoundController.finishRound);
app.post('/round/finish/v4/:round', RoundController.finishRoundV4);
app.post('/round/eventfinish/v4/:round', RoundController.finishRoundV4);

app.get('/battlepass', BattlePassController.getBattlePass);
app.post('/battlepass/claimv3', BattlePassController.claimReward);
app.post('/battlepass/claim', BattlePassController.claimReward);
app.post('/battlepass/claimv2', BattlePassController.claimReward);
app.post('/battlepass/purchase', BattlePassController.purchaseBattlePass);
app.post('/battlepass/purchasev2', BattlePassController.purchaseBattlePass);
app.post('/battlepass/purchasetier', BattlePassController.purchaseTier);
app.post('/battlepass/purchasetierv2', BattlePassController.purchaseTier);
app.post('/battlepass/purchasetierv3', BattlePassController.purchaseTier);
app.post('/battlepass/complete', BattlePassController.completeBattlePass);

app.get('/economy/purchase/:item', EconomyController.purchase); 
app.get('/economy/purchasegasha/:itemId/:count', EconomyController.purchaseGasha); 
app.get('/economy/purchaseluckyspin', EconomyController.purchaseLuckySpin); 
app.get('/economy/purchasedrop/:itemId/:count', EconomyController.purchaseLuckySpin); 
app.post('/economy/:currencyType/give/:amount', EconomyController.giveCurrency); 

app.get('/missions', MissionsController.getMissions);
app.post('/missions/:missionId/rewards/claim/v2', MissionsController.claimMissionReward);
app.post('/missions/objective/:objectiveId/:milestoneId/rewards/claim/v2', MissionsController.claimMilestoneReward);

app.post('/friends/request/accept', FriendsController.add);
app.delete('/friends/:UserId', FriendsController.remove);
app.get('/friends', FriendsController.list);
app.post('/friends/search', FriendsController.search);
app.post('/friends/request', FriendsController.request);
app.post('/friends/accept', FriendsController.accept);
app.post('/friends/request/decline', FriendsController.reject);
app.post('/friends/cancel', FriendsController.cancel);
app.get('/friends/request', FriendsController.pending);

app.get("/game-events/me", EventsController.getActive);

app.get("/news/getall", NewsController.GetNews);

app.post('/analytics', AnalyticsController.analytic);

app.get('/highscore/:type/list/', async (req, res, next) => {
  try {
    const { type } = req.params;
    const { start = 0, count = 100, country = 'global' } = req.query;

    const startNum = parseInt(start, 10);
    const countNum = parseInt(count, 10);

    if (!type) {
      return res.status(400).json({ error: "O tipo é necessário" });
    }

    if (isNaN(startNum) || isNaN(countNum)) {
      return res.status(400).json({ error: "Os parâmetros start e count devem ser números" });
    }

    const result = await UserModel.GetHighscore(type, country, startNum, countNum);

    res.json(result);
  } catch (err) {
    next(err);
  }
});

app.get("/social/interactions", SocialController.getInteractions);

app.get("/tournamentx/active", TournamentXController.getActive);
app.get("/tournamentx/active/v2", TournamentXController.getActive);
app.post("/tournamentx/:tournamentId/join", TournamentXController.join);
app.post("/tournamentx/:tournamentId/join/v2", TournamentXController.join);
app.post("/tournamentx/:tournamentId/leave", TournamentXController.leave);
app.post("/tournamentx/:tournamentId/leave/v2", TournamentXController.leave);
app.post("/round/tournament/finish/v2", TournamentXController.finish);

app.get("/api/v1/ping", async (req, res) => {
  res.status(200).send("OK");
});
app.post("/api/v1/userLoginExternal ", TournamentController.login);
app.get("/api/v1/tournaments", TournamentController.getActive);

app.get('/round/finish/:round', RoundController.finishRound);
app.get('/round/finishv2/:round', RoundController.finishRound);
app.post('/round/finish/v4/:round?', RoundController.finishRoundV4);
app.post('/round/eventfinish/v4/:round?', RoundController.finishRoundV4);

// Handle the v3 route pattern that the client is calling
app.post('/round/finish/v3/:country/:gameId/:userId', (req, res) => {
  // Extract round from request body and add it to params for compatibility
  req.params.round = req.body.Round;
  RoundController.finishRoundV4(req, res);
});

app.get('/economy/luckyspin', (req, res) =>
  EconomyController.getLuckySpin(req, res)
);





// Handle custom round finish for custom parties
app.post('/round/customroundfinish/:country/:gameId/:userId', RoundController.finishCustomRound);
app.post('//round/customroundfinish/:country/:gameId/:userId', RoundController.finishCustomRound);

// ---- Anfragen, die das Spiel schickt und die im Backend gefehlt haben (aus den Render-Logs) ----
// Skin/Emote/... ausruesten (das Spiel nutzt diese Route; sie war nicht vorhanden -> der Skin wurde nie gespeichert)
app.post('/user/inventory/selection', UserController.setEquippedCosmetic);
// Antworten in der Form, die das Spiel erwartet (leer, aber gueltig)
app.get('/economy/offers/purchasedV2/', (req, res) => res.json({}));
app.get('/economy/offers/purchasedV2', (req, res) => res.json({}));
app.get('/rewarded-videos', (req, res) => res.json({ RewardedVideos: [] }));
app.get('/collection-events/me', (req, res) => res.json({ CollectionEvents: [] }));
app.get('/rewards/pending', (req, res) => res.json({ PendingRewards: [] }));

const seen404 = new Set();
app.use((req, res, next) => {
  const key = req.method + " " + req.path;
  if (!seen404.has(key)) { seen404.add(key); console.log("[404] nicht vorhanden:", key, JSON.stringify(req.body || {}).slice(0, 200)); }
  res.status(404).send("Not found");
});
app.use(errorControll);

app.listen(PORT, () => {
  const currentDate = new Date().toLocaleString().replace(",", " |");
  console.clear();
  Console.log(
    "Server",
    `[${Title}] | ${currentDate} | ${CryptoUtils.SessionToken()}`
  );
  Console.log("Server", `Listening on port ${PORT}`);
});

// Discord-Bot im selben Dienst starten (Render-Variablen: RUN_BOT=true und DISCORD_TOKEN)
process.on("unhandledRejection", (e) => console.error("Unhandled rejection:", e));
if (String(process.env.RUN_BOT).toLowerCase() !== "true") {
  console.log('[Bot] aus: Variable RUN_BOT ist nicht "true"');
} else if (!process.env.DISCORD_TOKEN) {
  console.log("[Bot] aus: Variable DISCORD_TOKEN fehlt");
} else {
  try {
    console.log("[Bot] wird gestartet ...");
    require("./bot.js");
  } catch (e) {
    console.error("Discord-Bot konnte nicht starten:", e);
  }
}
