import arena from '@shared/maps/arena.json';
import { version } from '../package.json';
import './style.css';
import { SoundBoard } from './audio/soundBoard';
import { radiansToAngle } from './game/angle';
import { type GameMap, parseTiledMap } from './game/map';
import { FIXED_SCALE, moveParams, RULES } from './game/rules';
import {
  Controls,
  keyboardLayout,
  type KeyboardLayoutMap,
  keyName,
  movementKeyLabels,
} from './input/controls';
import { LOCAL_PLAYER_ID, LocalGame } from './local/localGame';
import {
  ApiError,
  createRoom,
  fetchLeaderboard,
  ROOM_CODE_PATTERN,
  serverUrl,
  waitForServer,
} from './net/api';
import { NAME_PATTERN } from './net/protocol';
import { conditionsFromQuery } from './net/socket';
import { startSession } from './online/session';
import { AttractCamera } from './render/attract';
import { Scene } from './render/scene';
import { type KeyBindings, loadSettings, saveSettings, type Settings } from './settings';
import { Hud } from './ui/hud';
import { LeaderboardPanel } from './ui/leaderboard';
import { closeMessage, Lobby } from './ui/lobby';
import { SettingsPanel } from './ui/settings';

const NAME_KEY = 'rift-arena:pseudo';
/** Dépôt public du projet, en bas de l'écran titre. */
const SOURCE_URL = 'https://github.com/Matteixou/rift-arena';
/** Joueurs au plus par salon (règle du serveur, internal/room). */
const MAX_PLAYERS = 10;

/**
 * Partie en ligne (par défaut) : accueil, réveil du serveur, salon par lien
 * (?salon=code). Paramètres de test : ?lag=150&jitter=20&loss=2 simulent une
 * mauvaise connexion, ?predict=0 coupe la prédiction, ?debug=1 ouvre la page
 * de debug réseau.
 */
async function startOnline(
  host: HTMLElement,
  map: GameMap,
  params: URLSearchParams,
): Promise<void> {
  const server = serverUrl();
  const requested = params.get('salon');
  let roomCode = requested && ROOM_CODE_PATTERN.test(requested) ? requested : null;
  const lobby = new Lobby(host, savedName(), {
    version,
    roundSeconds: RULES.round.duration,
    weapons: RULES.weapons.length,
    maxPlayers: MAX_PLAYERS,
    sourceUrl: SOURCE_URL,
  });
  // Commandes de l'écran titre : les touches choisies, nommées d'après le clavier.
  let layout: KeyboardLayoutMap | null = null;
  const showKeys = (k: KeyBindings): void => {
    lobby.setKeys(
      [k.up, k.left, k.down, k.right].map((code) => keyName(code, layout)),
      keyName(k.reload, layout),
    );
  };
  const { sounds, panel, keys } = setupSettings(host, (s) => {
    showKeys(s.keys);
  });
  showKeys(keys());
  void keyboardLayout().then((l) => {
    layout = l;
    showKeys(keys());
  });
  lobby.onSettings = () => {
    panel.open();
  };
  const scene = await Scene.create(host, map, RULES.player.maxHealth);
  // Derrière l'écran titre, la carte défile lentement.
  const attract = new AttractCamera(
    scene,
    map.width * (map.tileSize / FIXED_SCALE),
    map.height * (map.tileSize / FIXED_SCALE),
  );
  attract.start();

  await waitForServer(server, () => {
    lobby.setWaking(true);
  });
  lobby.setReady(roomCode);
  const leaderboard = new LeaderboardPanel((period) => fetchLeaderboard(server, period));
  lobby.attach(leaderboard.root);
  void leaderboard.refresh();

  const setRoom = (code: string | null): void => {
    roomCode = code;
    const url = new URL(location.href);
    if (code) url.searchParams.set('salon', code);
    else url.searchParams.delete('salon');
    history.replaceState(null, '', url);
  };

  lobby.onNewRoom = () => {
    setRoom(null);
    lobby.clearError();
    lobby.setReady(null);
  };

  lobby.onPlay = (name) => {
    saveName(name);
    void (async () => {
      let code = roomCode;
      if (!code) {
        lobby.setBusy('Création du salon…');
        try {
          code = await createRoom(server);
        } catch (err) {
          lobby.showError(err instanceof ApiError ? err.message : 'Création du salon impossible.');
          return;
        }
        setRoom(code);
      }
      lobby.setBusy(`Connexion au salon ${code}…`);
      startSession({
        server,
        code,
        name,
        map,
        scene,
        host,
        conditions: conditionsFromQuery(params),
        predict: params.get('predict') !== '0',
        debug: params.get('debug') === '1',
        roomLink: location.href,
        sounds,
        keys,
        settings: panel,
        onStart: () => {
          attract.stop();
          lobby.hide();
        },
        onEnd: (closeCode) => {
          attract.start();
          const { text, offerNewRoom, serverLost } = closeMessage(closeCode);
          lobby.showError(text, offerNewRoom);
          void leaderboard.refresh();
          if (!serverLost) {
            lobby.setReady(roomCode);
            return;
          }
          // Le serveur a pu redémarrer ou tomber : le bouton Jouer attend
          // qu'il réponde de nouveau, l'erreur reste affichée.
          lobby.setWaking(false);
          void waitForServer(server, () => {
            lobby.setWaking(true);
          }).then(() => {
            lobby.setReady(roomCode);
          });
        },
      });
    })();
  };
}

/**
 * Réglages enregistrés, bruitages et fenêtre des réglages. Le son n'est créé
 * qu'au premier clic ou à la première touche : les navigateurs l'exigent.
 */
function setupSettings(
  host: HTMLElement,
  onChange: (s: Settings) => void,
): {
  sounds: SoundBoard;
  panel: SettingsPanel;
  keys: () => KeyBindings;
} {
  let settings = loadSettings();
  const sounds = new SoundBoard(settings.volume);
  const unlock = (): void => {
    sounds.unlock();
  };
  window.addEventListener('pointerdown', unlock, { capture: true });
  window.addEventListener('keydown', unlock, { capture: true });
  const panel = new SettingsPanel(settings);
  host.append(panel.root);
  void keyboardLayout().then((layout) => {
    panel.setLayout(layout);
  });
  panel.onChange = (s) => {
    settings = s;
    sounds.setVolume(s.volume);
    saveSettings(s);
    onChange(s);
  };
  panel.onPreview = () => {
    sounds.play('pistol');
  };
  return { sounds, panel, keys: () => settings.keys };
}

/** Aperçu local, sans serveur (?local=1) : le déplacement est le vrai. */
async function startLocal(host: HTMLElement, map: GameMap): Promise<void> {
  const game = new LocalGame(map, RULES, moveParams(RULES));
  const scene = await Scene.create(host, map, RULES.player.maxHealth);
  const controls = new Controls(scene.canvas, RULES.weapons.length);
  const hud = new Hud(host, RULES.weapons);
  void movementKeyLabels().then((label) => {
    hud.setMovementKeys(label);
  });

  scene.app.ticker.add((ticker) => {
    game.update(ticker.deltaMS, () => {
      const c = controls.sample();
      const self = scene.toScreen(game.x / FIXED_SCALE, game.y / FIXED_SCALE);
      const angle = radiansToAngle(Math.atan2(c.pointerY - self.y, c.pointerX - self.x));
      return { buttons: c.buttons, weapon: c.weapon, angle };
    });
    const a = game.alpha;
    const x = (game.prevX + (game.x - game.prevX) * a) / FIXED_SCALE;
    const y = (game.prevY + (game.y - game.prevY) * a) / FIXED_SCALE;
    scene.follow(x, y);
    const self = scene.toScreen(x, y);
    const c = controls.peek();
    scene.aimAt(c.pointerX, c.pointerY);
    scene.drawPlayers([
      {
        id: LOCAL_PLAYER_ID,
        x,
        y,
        angle: Math.atan2(c.pointerY - self.y, c.pointerX - self.x),
        name: 'Vous',
        colorIndex: 0,
        weapon: game.weapon,
        self: true,
      },
    ]);
    scene.drawTracers(game.tracers);
    hud.update(ticker.deltaMS, game.weapon, x, y);
  });
}

function savedName(): string {
  try {
    const name = localStorage.getItem(NAME_KEY) ?? '';
    return NAME_PATTERN.test(name) ? name : '';
  } catch {
    return '';
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // stockage indisponible (navigation privée stricte) : sans importance
  }
}

const host = document.getElementById('app');
if (!host) throw new Error('élément #app introuvable');
const map = parseTiledMap(arena);
const params = new URLSearchParams(location.search);
void (params.has('local') ? startLocal(host, map) : startOnline(host, map, params));
