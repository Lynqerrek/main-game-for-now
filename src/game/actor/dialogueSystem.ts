import * as THREE from 'three';
import { MAX_STAMINA } from '../movement';
import {
  ChatBubbleTone,
  DialogueAction,
  DialoguePromptOption,
  DialoguePromptTelemetry,
  GestureType,
  NpcPersonality,
} from '../types';
import { shortestAngleDiff } from './npcBrainState';
import { PedActor } from './pedActor';
import { NpcMood, PlayerReputationState } from './types';

export const PERSONALITY_LABELS: Record<NpcPersonality, string> = {
  friendly: 'Friendly',
  nervous: 'Nervous',
  proud: 'Proud',
  stoic: 'Stoic',
  grumpy: 'Grumpy',
};

export const MOOD_LABELS: Record<NpcMood, string> = {
  CALM: 'Calm',
  WARY: 'Wary',
  CONFRONTING: 'Confronting',
  COMBAT: 'Hostile',
  SCARED: 'Scared',
  CORNERED: 'Cornered',
};

export interface SocialOutcome {
  nextMood: 'CALM' | 'WARY' | 'CONFRONTING' | 'COMBAT' | 'SCARED';
  duration: number;
  statusLabel: string;
  standDownTargetId?: string;
}

export interface NpcSocialBrainHandle {
  readonly actor: PedActor;
  applySocialDialogueOutcome(outcome: SocialOutcome, player: PedActor, worldTime: number): void;
  standDownFromTarget(targetId: string, worldTime: number, sayLine?: boolean): void;
}

export const PLAYER_COMBAT_TRASH_TALK = [
  'Stay sharp—you’re wide open!',
  'Too slow! Eat that combination!',
  'You call that blocking?!',
  'Hands up, amateur!',
  'Come on then—keep swinging!',
];

export const PLAYER_KNOCKDOWN_LINES = [
  'Sit down on the concrete!',
  'Told you to keep your chin tucked!',
  'Hit the pavement, pal!',
  'Gravity check—stay down!',
];

export const PLAYER_KO_LINES = [
  'Lights out. Should’ve walked away.',
  'Night-night. Next time mind your business.',
  'And stay down!',
];

export const PLAYER_BLOCK_LINES = [
  'Too slow—blocked that clean!',
  'Gotta hit harder than that!',
  'Read you like a book!',
  'Nice try—right off the guard!',
];

const PLAYER_LINES: Record<DialogueAction, { friendly: string[]; default: string[] }> = {
  GREET: {
    friendly: [
      'What’s good, homie? Stay sharp.',
      'All love on the block today.',
      'Good seeing you out here, fam.',
      'Keep your head up, our block for life.',
    ],
    default: [
      'Hey there. Nice day out.',
      'How’s it going today?',
      'Afternoon. Stay safe out here.',
      'Just passing through, partner.',
    ],
  },
  SMALL_TALK: {
    friendly: [
      'Block looking quiet—stay locked in.',
      'You holding it down out here, homie?',
      'Need backup, just say the word.',
      'We running this whole street today.',
    ],
    default: [
      'Quiet afternoon around here, huh?',
      'Seen anything crazy down the block?',
      'Just taking in the neighborhood air.',
      'Hope your day’s treating you alright.',
    ],
  },
  DEFUSE: {
    friendly: [
      'Whoa, easy—call it off, we’re good.',
      'Relax homie, stand down on this one.',
      'Chill out, no need to keep swinging.',
    ],
    default: [
      'Whoa, easy now. No trouble here.',
      'Calm down, I’m backing off.',
      'Hey, take a breath. We’re cool.',
      'Relax, nobody needs a fight today.',
    ],
  },
  BREAK_UP_FIGHT: {
    friendly: [
      'Hey! Both of you—break it up right now!',
      'Stop swinging, everybody chill out!',
    ],
    default: [
      'Hey! Break it up, both of you!',
      'Enough! Split it up before somebody drops!',
      'Whoa, stop fighting! Everybody step back!',
    ],
  },
  ANTAGONIZE: {
    friendly: [
      'Man, you looking real foolish right now.',
      'Quit talking sideways before I check you.',
      'You always look that lost?',
    ],
    default: [
      'You got a real punchable face, pal.',
      'Keep staring and see what happens.',
      'Yeah? You look like all bark to me.',
      'Get out my sight before I move you.',
    ],
  },
  TAUNT: {
    friendly: [
      'That weak guard ain’t stopping nothing!',
      'All that noise and still no hands!',
    ],
    default: [
      'You call that a stance? My grandma hits harder!',
      'Keep dancing—you terrified to throw!',
      'Talk all day, you still folding in two hits!',
      'Come on then, show me what you got!',
    ],
  },
  THREATEN: {
    friendly: [
      'Don’t test me right now. Step back.',
      'Try something and you’re hitting the pavement.',
    ],
    default: [
      'Hands up and back off—don’t make me drop you!',
      'Do what I say right now or you’re eating asphalt.',
      'Hands where I can see ’em. Step back!',
      'Keep your palms up and stay out of my way!',
    ],
  },
  DISMISS_NPC: {
    friendly: [
      'Go on, catch a breather down the block.',
      'Take off for a bit, I got this.',
    ],
    default: [
      'Get outta here. We’re done.',
      'Take a hike before I change my mind.',
      'Keep walking and don’t look back.',
      'Move along now. Beat it.',
    ],
  },
};

const PLAYER_RAGDOLL_LINES: Partial<Record<DialogueAction, string[]>> = {
  DEFUSE: [
    'Alright, ease up—stay down and catch your breath.',
    'We’re square. Take a second before you get up.',
  ],
  SMALL_TALK: [
    'Whoa… rough fall. You alright down there?',
    'You good, or did the pavement win that round?',
  ],
  TAUNT: [
    'How’s the concrete taste from down there?',
    'Look at you folded on the sidewalk!',
  ],
  THREATEN: [
    'Stay right there on the ground! Don’t even try getting up!',
    'Keep your hands up when you stand—understand me?!',
  ],
};

const NPC_RAGDOLL_REPLIES: Record<
  NpcPersonality,
  { calm: string[]; tense: string[]; mock: string[]; threaten: string[] }
> = {
  friendly: {
    calm: ['Ugh… man, my ribs… thanks for easing up.', 'Oof… yeah, catching my breath…'],
    tense: ['Argh… alright, alright, I’m staying put…'],
    mock: ['Man, come on—don’t kick a guy while he’s down!'],
    threaten: ['Okay!! Hands up, I’m staying down—just chill!'],
  },
  nervous: {
    calm: ['Owww… please don’t hit me again…', 'M-my back… thank you… I won’t move…'],
    tense: ['Please!! I’m already down—leave me alone!!'],
    mock: ['Stop laughing at me… everything hurts…'],
    threaten: ['I’m staying down!! I swear, hands up—don’t stomp me!!'],
  },
  proud: {
    calm: ['Ghhk… lucky shot. Give me a second…', 'Tch… floor’s cold. Back off a step.'],
    tense: ['Don’t get comfortable… I ain’t done…'],
    mock: ['Shut your mouth… wait till I’m back on my feet!'],
    threaten: ['Ugh… alright, alright! Back off—I hear you…'],
  },
  stoic: {
    calm: ['Ugh… knocked the wind outta me.', 'Alright. Taking a breather here.'],
    tense: ['I’ll stand when I’m ready.'],
    mock: ['Enjoy it while it lasts.'],
    threaten: ['Smart enough not to push it. Hands clear.'],
  },
  grumpy: {
    calm: ['Owww, my damn hip… leave me be.', 'Ughh… concrete’s harder than it looks…'],
    tense: ['Don’t stand over me, punk…'],
    mock: ['Laugh it up, jerk—my back’s killing me!'],
    threaten: ['Alright, alright!! Quit yelling, I’m staying right here!'],
  },
};

const NPC_REPLIES: Record<
  NpcPersonality,
  Record<DialogueAction, { calm: string[]; tense: string[] }>
> = {
  friendly: {
    GREET: {
      calm: [
        'Ay, what’s up! Good to see you!',
        'All good over here, stay blessed!',
        'You know how we do—stay solid!',
        'Right back at you, homie!',
      ],
      tense: ['Alright, alright—good looking out.', 'Yeah, we good. Appreciate that.'],
    },
    SMALL_TALK: {
      calm: [
        'Everything’s solid on our end, fam!',
        'Just keeping an eye on the block!',
        'You already know—staying ready!',
      ],
      tense: ['Just trying to keep things cool out here.'],
    },
    DEFUSE: {
      calm: ['No worries at all, we’re cool.', 'All love, forget about it.'],
      tense: [
        'Alright, my bad—I’m cooling off.',
        'Okay, you right. Standing down—still watching you though.',
        'Peace, peace. Hands down, just keep your distance.',
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Alright, alright—dropping it! Good call.', 'Yeah, you’re right—stepping back!'],
      tense: ['Okay, I hear you! Calling it off right now!'],
    },
    ANTAGONIZE: {
      calm: [
        'Whoa, what’s got into you today?',
        'Hey now, why you talking crazy?',
        'C’mon man, I thought we were cool!',
      ],
      tense: [
        'Alright, you really pushing my patience!',
        'Don’t start something we both regret!',
      ],
    },
    TAUNT: {
      calm: ['Man, why you trying to bait me?!'],
      tense: ['Stop talking trash and relax!', 'Don’t push me, seriously!'],
    },
    THREATEN: {
      calm: [
        'Whoa—chill! Hands up, I’m stepping back!',
        'Easy! Look, I’ll listen—no problems here!',
      ],
      tense: ['Alright, alright! Hands up—I’m obeying, just don’t swing!', 'Okay!! I’m out!'],
    },
    DISMISS_NPC: {
      calm: ['Alright, catch you later then.', 'Sure thing, heading out.'],
      tense: ['Yeah, yeah—I’m walking away right now.'],
    },
  },
  nervous: {
    GREET: {
      calm: [
        'Oh! H-hey there… nice weather, right?',
        'Hi! Just minding my own business!',
        'Hey—hope you’re having a quiet day.',
      ],
      tense: ['Oh—hi! Please don’t startle me like that!'],
    },
    SMALL_TALK: {
      calm: [
        'Yeah, super quiet! Hopefully it stays that way…',
        'I’m just trying to get home in one piece!',
        'People around here get wild fast, huh?',
      ],
      tense: ['Just keeping my head down…'],
    },
    DEFUSE: {
      calm: ['Okay… good, good. Thank you.', 'Whew, alright. Stay safe.'],
      tense: [
        'Okay! Thank goodness, I’m backing away slowly…',
        'Alright, no trouble—just keeping an eye out!',
        'Phew… yeah, let’s just keep space.',
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Thank goodness! Yes, stopping right now!', 'I didn’t even want to fight—I’m backing off!'],
      tense: ['Okay!! I’m stopping, I swear!!'],
    },
    ANTAGONIZE: {
      calm: [
        'H-hey, leave me alone, man!',
        'Why are you picking on me?!',
        'Please, I didn’t do anything to you!',
      ],
      tense: ['Stop it! Stay away from me!', 'Don’t come any closer!'],
    },
    TAUNT: {
      calm: ['I’m not trying to fight you!'],
      tense: ['Please don’t hurt me! Stop yelling!'],
    },
    THREATEN: {
      calm: [
        'Okay, okay!! Hands are up—I’ll do whatever you say!',
        'H-hey, palms up! Stepping out of your way right now!',
      ],
      tense: [
        'Okay!! Okay, I’m running—leave me alone!',
        'Please don’t hit me! I’m getting out of here!',
      ],
    },
    DISMISS_NPC: {
      calm: ['Yes sir! Walking away right now!', 'Thank you—I’m gone!'],
      tense: ['Going! I’m gone, I’m gone!'],
    },
  },
  proud: {
    GREET: {
      calm: [
        'Respect. Keep stepping smart.',
        'Yeah? What’s good on your end.',
        'Nodding back. Don’t get comfortable.',
      ],
      tense: ['Hmph. Watch your tone next time.'],
    },
    SMALL_TALK: {
      calm: [
        'Nobody runs this side of the street like I do.',
        'Keep your eyes open and your chin high.',
        'Lot of talkers around here—few real ones.',
      ],
      tense: ['Save the chatter.'],
    },
    DEFUSE: {
      calm: ['Yeah, smart move walking away.', 'Keep it moving then.'],
      tense: [
        'Hmph. Alright, we pause—but don’t try no cheap stuff.',
        'Calling peace? Fine—I’m keeping eyes on you.',
        'Back up slow. One twitch and we’re back on.',
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Tch… lucky you stepped in. Walking away.', 'Fine—fight’s over for now.'],
      tense: ['Alright! Only dropping it ’cause you’re right here!'],
    },
    ANTAGONIZE: {
      calm: [
        'Say that again to my face, clown!',
        'Oh, you think you tough out here?',
        'Keep yapping and test your chin!',
      ],
      tense: ['That’s it—square up right now!', 'You asked for this smoke, fool!'],
    },
    TAUNT: {
      calm: ['Don’t run your mouth unless you’re swinging!'],
      tense: ['Oh you dead wrong for saying that!', 'Come prove it then, loudmouth!'],
    },
    THREATEN: {
      calm: [
        'You ain’t scaring nobody around here!',
        'Check your tone before I check your jaw!',
      ],
      tense: [
        'Alright, alright!! Hands up—take it easy, you got it!',
        'Put ’em up then! Let’s go!',
      ],
    },
    DISMISS_NPC: {
      calm: ['Don’t act like you’re dismissing me.', 'Yeah, whatever—I got places to be.'],
      tense: ['Fine. Watch your back next time.'],
    },
  },
  stoic: {
    GREET: {
      calm: ['Afternoon.', 'Stay observant out here.', 'Nod. Keep moving.', 'Quiet block today. Good.'],
      tense: ['Keep your distance.'],
    },
    SMALL_TALK: {
      calm: [
        'Street’s been calm. Keep it that way.',
        'Seen fools start trouble over nothing.',
        'Stay sharp. That’s all there is to it.',
      ],
      tense: ['Not in the mood for small talk.'],
    },
    DEFUSE: {
      calm: ['Understood. Carry on.', 'Good. No issue.'],
      tense: [
        'Fair enough. Standing down—stay where I can see you.',
        'Cooler heads win. Don’t try anything slick.',
        'Fine. Peace—just keep your hands clear.',
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Good timing. Calling it off.', 'Understood. Stepping back from this.'],
      tense: ['Fine. Both guards down.'],
    },
    ANTAGONIZE: {
      calm: [
        'Empty noise doesn’t impress me.',
        'Find someone else to bother.',
        'You’re wasting both our time.',
      ],
      tense: ['Keep pushing and I’ll put you down.', 'Last warning. Step off.'],
    },
    TAUNT: {
      calm: ['Talk is cheap.'],
      tense: ['Less barking. More breathing room.', 'You’re trying too hard.'],
    },
    THREATEN: {
      calm: ['Don’t bluff what you can’t finish.', 'Careful. I don’t flinch easy.'],
      tense: ['Alright—hands up. Not worth dying over.', 'Step closer and find out.'],
    },
    DISMISS_NPC: {
      calm: ['Fine. Moving along.', 'Understood.'],
      tense: ['Smart choice ending this.'],
    },
  },
  grumpy: {
    GREET: {
      calm: ['Yeah, yeah. Keep moving.', 'What do you want? Make it quick.', 'Hmph. At least somebody’s polite.'],
      tense: ['Don’t sweet-talk me now.'],
    },
    SMALL_TALK: {
      calm: [
        'Too many loudmouths on this sidewalk.',
        'Back hurts, feet hurt, everybody’s annoying.',
        'Unless you got cash, keep it short.',
      ],
      tense: ['Save your breath!'],
    },
    DEFUSE: {
      calm: ['Yeah, whatever. Beat it.', 'Good. Leave me in peace.'],
      tense: [
        'Tch… fine. Stay in front of me where I can see you.',
        'Alright, calling peace—don’t pull no sucker punch!',
        'Keep your distance and we won’t swing again.',
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Tch… fine! Wasn’t worth the headache anyway!', 'Alright, breaking it up!'],
      tense: ['Fine! Tell that idiot to stay back too!'],
    },
    ANTAGONIZE: {
      calm: [
        'You got a real mouth on you, punk!',
        'Keep talking and I’ll shut it for you!',
        'Get lost before I lose my temper!',
      ],
      tense: ['I had enough of your mouth!', 'Now you’re gonna get it!'],
    },
    TAUNT: {
      calm: ['Oh, you think you funny?!'],
      tense: ['Keep running that trap and lose teeth!', 'I’m gonna wipe that grin off!'],
    },
    THREATEN: {
      calm: [
        'Who the hell you think you’re talking to?!',
        'Wave that finger again and lose it!',
      ],
      tense: ['Okay, okay! Hands up—just get outta my face!', 'Alright, wise guy—let’s dance!'],
    },
    DISMISS_NPC: {
      calm: ['Good—gladly getting away from you.', 'Yeah, yeah, I’m walking!'],
      tense: ['Hmph. Better off without this headache.'],
    },
  },
};

export const COMBAT_TRASH_TALK: Record<NpcPersonality, string[]> = {
  friendly: [
    'Come on—don’t make me hurt you!',
    'You asked for this scrap!',
    'Stay down before it gets worse!',
  ],
  nervous: [
    'Stay back!! Just leave me alone!',
    'Stop swinging at me!',
    'Get off me!!',
  ],
  proud: [
    'That all you got, fool?!',
    'Keep your hands up, amateur!',
    'You swinging at ghosts right now!',
    'Eat that leather, punk!',
  ],
  stoic: [
    'Sloppy guard.',
    'You’re leaving yourself open.',
    'Watch your spacing.',
    'End this quick.',
  ],
  grumpy: [
    'Hold still so I can drop you!',
    'Gonna wish you stayed home today!',
    'Shut up and take this beating!',
    'You fight like a wet noodle!',
  ],
};

export const LOSING_DEFUSE_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Whoa, hold up! You got me—let’s stop!',
    'Alright, chill! No more swinging, I’m done!',
  ],
  nervous: [
    'Please stop!! I give up, I’m done!',
    'Whoa—easy! Don’t hit me again, I yield!',
  ],
  proud: [
    'Tch… alright, pause! Enough—let’s call it!',
    'Hold on—we made our point! Back off!',
  ],
  stoic: [
    'Enough. You proved your point—standing down.',
    'Hold. No reason to keep going.',
  ],
  grumpy: [
    'Alright, alright, enough! Quit swinging!',
    'Whoa—chill out! I had enough of this!',
  ],
};

const SELF_TALK_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Beautiful day on the block.',
    'Gotta check on the crew later.',
    'Feels good just walking the block.',
  ],
  nervous: [
    'Just keep my head down and keep walking…',
    'Man, this neighborhood gets tense fast…',
    'Did somebody just look at me?',
  ],
  proud: [
    'Looking sharp out here today.',
    'Nobody runs this sidewalk better.',
    'Keep my guard sharp, always.',
  ],
  stoic: [
    'Quiet street. Stay observant.',
    'Keep moving. Mind your own business.',
    'Same block, another day.',
  ],
  grumpy: [
    'Man, my feet are killing me…',
    'Everybody walking slow today.',
    'Need a coffee before I deal with fools.',
  ],
};

const AMBIENT_FRIENDLY_LINES = [
  'Yo, how’s the block looking?',
  'Stay sharp out here.',
  'Catch you later!',
  'Good weather for a walk.',
  'All quiet on this end.',
];

const AMBIENT_RIVAL_LINES = [
  'Wrong side of the street, fool.',
  'Keep walking, punk.',
  'Watch yourself around here.',
];

const AMBIENT_ANTAGONIZE_LINES = [
  'Watch where you stepping, clown.',
  'You taking up the whole sidewalk!',
  'Quit staring at me like that.',
];

const AMBIENT_DEFUSE_REACT_LINES = [
  'Easy, man—just passing through.',
  'Chill out, nobody wants trouble.',
  'My bad, keeping it moving.',
];

const AMBIENT_PUSHBACK_LINES = [
  'Say that again to my face!',
  'Who you calling clown?!',
  'Keep walking before I check you!',
];

const WITNESS_DEFUSE_LINES = [
  'Hey! Break it up right now!',
  'Chill out, both of you!',
  'Nobody needs to get hurt here!',
  'Take a breath and walk away!',
];

const WITNESS_HECKLE_LINES = [
  'Yeah! Swing on him already!',
  'Somebody drop this fool!',
  'Ooh, keep your hands up!',
  'Weak guard—catch him!',
];

const WITNESS_PANIC_LINES = [
  'Whoa!! They’re throwing hands!',
  'Somebody stop ’em!',
  'Oh man, this is getting ugly!',
];

export function pickDialogueLine(lines: readonly string[]): string {
  return lines[Math.floor(Math.random() * lines.length)] ?? '';
}

function getActiveNpcFightParticipants(
  player: PedActor,
  target: PedActor,
  npcActors: readonly PedActor[]
): PedActor[] {
  const out: PedActor[] = [];
  const tPos = target.movement.pos;
  const pPos = player.movement.pos;
  for (let i = 0; i < npcActors.length; i++) {
    const npc = npcActors[i];
    if (npc.movement.wasted) continue;
    const fightingOtherNpc =
      (npc.aiMood === 'COMBAT' ||
        npc.aiMood === 'CONFRONTING' ||
        npc.aiStatusLabel === 'TRYING TO DEFUSE') &&
      Boolean(npc.aiTargetActorId) &&
      npc.aiTargetActorId !== player.id;
    if (!fightingOtherNpc) continue;
    const dTarget = npc.movement.pos.distanceTo(tPos);
    const dPlayer = npc.movement.pos.distanceTo(pPos);
    if (dTarget <= 6.5 || dPlayer <= 6.5) {
      out.push(npc);
    }
  }
  return out;
}

export function findDialogueTarget(
  player: PedActor,
  npcActors: readonly PedActor[],
  camDir: THREE.Vector3
): { npc: PedActor; dist: number } | null {
  if (player.movement.wasted || player.movement.ragdollState.active) return null;

  const pPos = player.movement.pos;
  const maxDist = 5.4;

  const locked = player.combat.lockedTargetDummy;
  if (locked) {
    for (let i = 0; i < npcActors.length; i++) {
      const npc = npcActors[i];
      if (npc.id !== locked.id) continue;
      if (npc.movement.wasted) break;
      const d = pPos.distanceTo(npc.movement.pos);
      if (d <= maxDist) {
        return { npc, dist: d };
      }
      break;
    }
  }

  const fwdX = Math.sin(player.movement.currentRotation);
  const fwdZ = Math.cos(player.movement.currentRotation);
  const camLen = Math.hypot(camDir.x, camDir.z);
  const cX = camLen > 1e-4 ? camDir.x / camLen : fwdX;
  const cZ = camLen > 1e-4 ? camDir.z / camLen : fwdZ;

  let bestNpc: PedActor | null = null;
  let bestDist = maxDist;
  let bestScore = -Infinity;

  for (let i = 0; i < npcActors.length; i++) {
    const npc = npcActors[i];
    if (npc.movement.wasted) continue;
    const dx = npc.movement.pos.x - pPos.x;
    const dy = Math.abs(npc.movement.pos.y - pPos.y);
    const dz = npc.movement.pos.z - pPos.z;
    if (dy > 2.2) continue;
    const d = Math.hypot(dx, dz);
    if (d > maxDist || d < 0.05) continue;

    const nx = dx / d;
    const nz = dz / d;
    const camDot = nx * cX + nz * cZ;
    const bodyDot = nx * fwdX + nz * fwdZ;
    if (camDot < 0.28 && bodyDot < 0.35 && d > 1.85) continue;

    const score = (maxDist - d) * 1.4 + camDot * 3.2 + bodyDot * 1.1;
    if (score > bestScore) {
      bestScore = score;
      bestNpc = npc;
      bestDist = d;
    }
  }

  return bestNpc ? { npc: bestNpc, dist: bestDist } : null;
}

export function buildDialoguePrompt(
  player: PedActor,
  target: PedActor,
  dist: number,
  npcActors: readonly PedActor[] = [],
  worldTime = 0
): DialoguePromptTelemetry {
  const isFriendlyHomie = Boolean(target.groupId && target.groupId === player.groupId);
  const isRagdolled = target.movement.ragdollState.active;
  const betrayed = !isFriendlyHomie && worldTime < target.betrayedTruceUntil;
  const fightParticipants = getActiveNpcFightParticipants(player, target, npcActors);
  const targetInNpcFight =
    fightParticipants.includes(target) ||
    (fightParticipants.length >= 2 && target.movement.pos.distanceTo(player.movement.pos) <= 5.2);

  const isScaredOrYielding =
    target.aiMood === 'SCARED' ||
    target.aiMood === 'CORNERED' ||
    target.aiStatusLabel === 'TRYING TO DEFUSE' ||
    target.aiStatusLabel === 'YIELDING' ||
    target.aiStatusLabel === 'OBEYING';
  const isTense = target.aiMood !== 'CALM' || target.dialogueIrritation >= 25;
  const onCooldown = player.dialogueCooldown > 0.05;

  let options: DialoguePromptOption[];
  let moodLabel: string;

  if (isRagdolled) {
    moodLabel = target.ragdoll.mode === 'GET_UP' ? 'Getting Up' : 'Downed';
    options = [
      {
        slot: 1,
        action: 'DEFUSE',
        label: betrayed ? 'No Trust' : 'Ease Up',
        keyHint: '1',
        disabled: onCooldown || betrayed,
      },
      { slot: 2, action: 'SMALL_TALK', label: 'You Good?', keyHint: '2', disabled: onCooldown },
      { slot: 3, action: 'TAUNT', label: 'Mock Down', keyHint: '3', disabled: onCooldown },
      { slot: 4, action: 'THREATEN', label: 'Stay Down', keyHint: '4', disabled: onCooldown },
    ];
  } else if (targetInNpcFight && fightParticipants.length >= 2) {
    moodLabel = fightParticipants.some((f) => f.aiMood === 'COMBAT') ? 'Brawl' : 'Fighting';
    options = [
      {
        slot: 1,
        action: 'BREAK_UP_FIGHT',
        label: 'Break Up Fight',
        keyHint: '1',
        disabled: onCooldown,
      },
      { slot: 2, action: 'TAUNT', label: 'Egg Them On', keyHint: '2', disabled: onCooldown },
      { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
      { slot: 4, action: 'THREATEN', label: 'Threaten Both', keyHint: '4', disabled: onCooldown },
    ];
  } else if (isScaredOrYielding) {
    moodLabel =
      target.aiStatusLabel === 'OBEYING'
        ? 'Obeying'
        : target.aiStatusLabel === 'TRYING TO DEFUSE'
        ? 'Yielding'
        : MOOD_LABELS[target.aiMood];
    options = [
      {
        slot: 1,
        action: 'DEFUSE',
        label: betrayed ? 'No Trust' : 'Defuse',
        keyHint: '1',
        disabled: onCooldown || betrayed,
      },
      { slot: 2, action: 'DISMISS_NPC', label: 'Dismiss', keyHint: '2', disabled: onCooldown },
      { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
      { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
    ];
  } else if (isTense) {
    moodLabel =
      target.aiStatusLabel === 'BETRAYED'
        ? 'Betrayed'
        : target.aiStatusLabel === 'WATCHING YOU'
        ? 'Watching'
        : MOOD_LABELS[target.aiMood];
    options = [
      {
        slot: 1,
        action: 'DEFUSE',
        label: betrayed ? 'No Trust' : isFriendlyHomie ? 'Call Off' : 'Defuse',
        keyHint: '1',
        disabled: onCooldown || betrayed,
      },
      { slot: 2, action: 'TAUNT', label: 'Taunt', keyHint: '2', disabled: onCooldown },
      { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
      { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
    ];
  } else {
    moodLabel = MOOD_LABELS[target.aiMood];
    options = [
      { slot: 1, action: 'GREET', label: 'Greet', keyHint: '1', disabled: onCooldown },
      {
        slot: 2,
        action: 'SMALL_TALK',
        label: isFriendlyHomie ? 'Hype Up' : 'Small Talk',
        keyHint: '2',
        disabled: onCooldown,
      },
      { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
      { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
    ];
  }

  return {
    targetId: target.id,
    targetName:
      targetInNpcFight && fightParticipants.length >= 2 && !isRagdolled
        ? `${target.title} (+${fightParticipants.length - 1})`
        : target.title,
    personalityLabel: PERSONALITY_LABELS[target.personality],
    moodLabel,
    distance: dist,
    options,
  };
}

function turnActorToward(actor: PedActor, targetX: number, targetZ: number, blend = 0.72): void {
  const dx = targetX - actor.movement.pos.x;
  const dz = targetZ - actor.movement.pos.z;
  if (dx * dx + dz * dz < 1e-4) return;
  const desired = Math.atan2(dx, dz);
  const diff = shortestAngleDiff(actor.movement.currentRotation, desired);
  actor.movement.currentRotation += diff * blend;
  actor.intent.refYaw = actor.movement.currentRotation;
  actor.intent.aimYaw = actor.movement.currentRotation;
}

function applyPhysicalSocialPush(
  pusher: PedActor,
  receiver: PedActor,
  strength: number,
  isKnockShove: boolean,
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void
): void {
  if (receiver.movement.ragdollState.active) return;
  const dx = receiver.movement.pos.x - pusher.movement.pos.x;
  const dz = receiver.movement.pos.z - pusher.movement.pos.z;
  const d = Math.hypot(dx, dz);
  if (d < 1e-4) return;
  const nx = dx / d;
  const nz = dz / d;

  receiver.movement.vel.x += nx * strength * 1.45;
  receiver.movement.vel.z += nz * strength * 1.45;
  receiver.movement.hitStaggerTimer = Math.max(receiver.movement.hitStaggerTimer, 0.24);
  receiver.dummy.applyHitImpulse?.(
    nx * strength * 1.15,
    nz * strength * 1.15,
    isKnockShove ? 1.35 : 0.75,
    true,
    receiver.movement.pos.y + 1.2,
    'FRONT_PUSH_KICK',
    'CHEST',
    false
  );
  onSpawnImpactFx(
    (pusher.movement.pos.x + receiver.movement.pos.x) * 0.5,
    receiver.movement.pos.y + 0.05,
    (pusher.movement.pos.z + receiver.movement.pos.z) * 0.5,
    0.45
  );
}

function clearReputationLinksForTarget(
  reputation: PlayerReputationState,
  targetId: string
): void {
  if (reputation.lastPlayerTargetId === targetId) {
    reputation.lastPlayerTargetId = null;
    reputation.lastPlayerTargetTime = -999;
  }
  if (reputation.lastPlayerAttackerId === targetId) {
    reputation.lastPlayerAttackerId = null;
    reputation.lastPlayerAttackedTime = -999;
  }
  if (reputation.lastVictimId === targetId || reputation.lastAttackerId === targetId) {
    reputation.lastViolenceTime = -999;
  }
}

function triggerNearbyGroupReactions(
  action: DialogueAction,
  player: PedActor,
  primaryTarget: PedActor,
  allNpcs: readonly PedActor[],
  onApplyBrainOutcome: (npc: PedActor, outcome: SocialOutcome, player: PedActor) => void
): void {
  let extras = 0;
  for (let i = 0; i < allNpcs.length; i++) {
    if (extras >= 2) break;
    const other = allNpcs[i];
    if (other === primaryTarget || other.movement.wasted || other.movement.ragdollState.active) {
      continue;
    }
    const dTarget = other.movement.pos.distanceTo(primaryTarget.movement.pos);
    const dPlayer = other.movement.pos.distanceTo(player.movement.pos);
    if (dTarget > 4.2 || dPlayer > 5.5) continue;

    if (
      (action === 'GREET' || action === 'SMALL_TALK') &&
      other.aiMood === 'CALM' &&
      other.bubbleTimer <= 0
    ) {
      extras++;
      other.socialFocusTimer = 3.2;
      other.socialFocusTargetId = player.id;
      const isHomie = Boolean(other.groupId && other.groupId === player.groupId);
      other.queueReply(
        0.72 + extras * 0.36,
        isHomie
          ? 'All good over here too!'
          : other.personality === 'grumpy'
          ? 'Yeah, afternoon.'
          : 'Hey! Good seeing y’all.',
        isHomie || other.personality === 'friendly' ? 'friendly' : 'neutral',
        other.personality === 'friendly' ? 'WAVE' : 'NOD',
        2.3
      );
    } else if (action === 'THREATEN' && other.aiMood !== 'COMBAT') {
      const sameNonFriendlyCrew =
        Boolean(other.groupId && other.groupId === primaryTarget.groupId) &&
        other.groupId !== player.groupId;
      if (other.personality === 'nervous' || (other.personality === 'friendly' && !sameNonFriendlyCrew)) {
        extras++;
        other.socialFocusTimer = 3.4;
        other.socialFocusTargetId = player.id;
        onApplyBrainOutcome(
          other,
          { nextMood: 'WARY', duration: 6.0, statusLabel: 'OBEYING' },
          player
        );
        other.queueReply(
          0.65 + extras * 0.28,
          'Whoa, chill!! Hands up—we hear you!',
          'scared',
          'HANDS_UP',
          2.4
        );
      }
    } else if (action === 'ANTAGONIZE' && other.aiMood === 'CALM') {
      const targetCrew =
        Boolean(other.groupId && other.groupId === primaryTarget.groupId) &&
        other.groupId !== player.groupId;
      if (targetCrew) {
        extras++;
        other.socialFocusTimer = 3.4;
        other.socialFocusTargetId = player.id;
        onApplyBrainOutcome(
          other,
          { nextMood: 'CONFRONTING', duration: 4.5, statusLabel: 'CONFRONTING' },
          player
        );
        other.queueReply(
          0.68 + extras * 0.25,
          'Hey, watch how you talking to my homie!',
          'hostile',
          'POINT',
          2.4
        );
      }
    }
  }
}

export function executePlayerDialogueAction(
  action: DialogueAction,
  player: PedActor,
  target: PedActor,
  reputation: PlayerReputationState,
  onApplyBrainOutcome: (npc: PedActor, outcome: SocialOutcome, player: PedActor) => void,
  onSpawnImpactFx: (x: number, y: number, z: number, strength: number) => void,
  allNpcs: readonly PedActor[] = [],
  worldTime = 0
): void {
  if (
    player.movement.wasted ||
    player.movement.ragdollState.active ||
    target.movement.wasted ||
    player.dialogueCooldown > 0.05
  ) {
    return;
  }

  player.dialogueCooldown = 0.95;
  const pPos = player.movement.pos;
  const tPos = target.movement.pos;
  const dist = Math.hypot(tPos.x - pPos.x, tPos.z - pPos.z);
  const isFriendlyGroup = Boolean(target.groupId && target.groupId === player.groupId);
  const isRagdolled = target.movement.ragdollState.active;
  const isTense = target.aiMood !== 'CALM' || target.dialogueIrritation >= 25;
  const fightParticipants = getActiveNpcFightParticipants(player, target, allNpcs);
  const isFightContext =
    !isRagdolled &&
    fightParticipants.length >= 2 &&
    (fightParticipants.includes(target) || dist <= 5.2);

  turnActorToward(player, tPos.x, tPos.z, 0.85);
  if (!isRagdolled && target.aiMood !== 'SCARED' && target.aiMood !== 'CORNERED') {
    target.socialFocusTimer = 3.8;
    target.socialFocusTargetId = player.id;
  }

  const ragLinePool = isRagdolled ? PLAYER_RAGDOLL_LINES[action] : undefined;
  const lineBank = PLAYER_LINES[action];
  const playerLine = ragLinePool
    ? pickDialogueLine(ragLinePool)
    : pickDialogueLine(isFriendlyGroup ? lineBank.friendly : lineBank.default);
  const playerTone: ChatBubbleTone =
    action === 'GREET' || action === 'SMALL_TALK'
      ? 'friendly'
      : action === 'DEFUSE' || action === 'DISMISS_NPC' || action === 'BREAK_UP_FIGHT'
      ? 'calm'
      : 'hostile';

  let playerGesture: GestureType = 'NOD';
  if (action === 'GREET' || action === 'SMALL_TALK') {
    const canDapUp =
      !isRagdolled &&
      dist < 2.15 &&
      (isFriendlyGroup ||
        (target.personality === 'friendly' && target.dialogueRapport >= 0) ||
        target.dialogueRapport >= 25);
    playerGesture =
      action === 'GREET' && canDapUp
        ? 'HANDSHAKE'
        : action === 'GREET'
        ? 'WAVE'
        : isRagdolled
        ? 'POINT'
        : 'NOD';
  } else if (action === 'DEFUSE' || action === 'BREAK_UP_FIGHT') {
    playerGesture = 'CALM_PALMS';
  } else if (action === 'DISMISS_NPC') {
    playerGesture = 'DISMISS';
  } else if (action === 'ANTAGONIZE' || action === 'TAUNT') {
    playerGesture = dist < 1.9 && action === 'ANTAGONIZE' ? 'POINT' : 'DISMISS';
  } else if (action === 'THREATEN') {
    playerGesture = 'THREATEN_FINGER';
  }

  player.say(playerLine, playerTone, 2.55);
  player.triggerGesture(playerGesture, 1.05, 1.0);

  const p = target.personality;
  let replyTone: ChatBubbleTone = 'neutral';
  let replyGesture: GestureType = 'NOD';
  let outcome: SocialOutcome | null = null;

  if (isRagdolled) {
    if (action === 'DEFUSE') {
      if (!isFriendlyGroup && worldTime < target.betrayedTruceUntil) {
        target.queueReply(
          0.36,
          'Get lost… cheap shot bastard…',
          'hostile',
          'NONE',
          2.6
        );
        return;
      }
      target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 40);
      target.dialogueFear = Math.max(0, target.dialogueFear - 30);
      target.combat.setAttackModeHeld(false);
      if (!isFriendlyGroup && worldTime - target.lastHitByPlayerTime < 22.0) {
        target.defusedAfterFightUntil = worldTime + 18.0;
        outcome = {
          nextMood: 'WARY',
          duration: 14.0,
          statusLabel: 'WATCHING YOU',
          standDownTargetId: target.id,
        };
      } else {
        outcome = {
          nextMood: 'CALM',
          duration: 9.0,
          statusLabel: 'CALMED DOWN',
          standDownTargetId: target.id,
        };
      }
      const pool = NPC_RAGDOLL_REPLIES[p][isTense ? 'tense' : 'calm'];
      target.queueReply(0.36, pickDialogueLine(pool), 'calm', 'NONE', 2.75);
      onApplyBrainOutcome(target, outcome, player);
      return;
    }

    if (action === 'SMALL_TALK') {
      target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport + 10, -100, 100);
      target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 16);
      const pool = NPC_RAGDOLL_REPLIES[p][isTense ? 'tense' : 'calm'];
      target.queueReply(0.36, pickDialogueLine(pool), 'neutral', 'NONE', 2.75);
      return;
    }

    if (action === 'TAUNT') {
      target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + 30, 0, 100);
      const pool = NPC_RAGDOLL_REPLIES[p].mock;
      target.queueReply(
        0.34,
        pickDialogueLine(pool),
        p === 'nervous' ? 'scared' : 'hostile',
        'NONE',
        2.75
      );
      if (p === 'proud' || p === 'grumpy') {
        onApplyBrainOutcome(
          target,
          { nextMood: 'COMBAT', duration: 12.0, statusLabel: 'MAD' },
          player
        );
      }
      return;
    }

    if (action === 'THREATEN') {
      target.dialogueFear = THREE.MathUtils.clamp(target.dialogueFear + 42, 0, 100);
      target.obeyTimer = 8.5;
      const pool = NPC_RAGDOLL_REPLIES[p].threaten;
      target.queueReply(0.34, pickDialogueLine(pool), 'scared', 'NONE', 2.75);
      onApplyBrainOutcome(
        target,
        {
          nextMood: p === 'nervous' ? 'SCARED' : 'WARY',
          duration: 8.5,
          statusLabel: p === 'nervous' ? 'TERRIFIED' : 'OBEYING',
          standDownTargetId: target.id,
        },
        player
      );
      return;
    }
  }

  if (action === 'BREAK_UP_FIGHT') {
    const participants = fightParticipants.length > 0 ? fightParticipants : [target];
    for (let i = 0; i < participants.length; i++) {
      const f = participants[i];
      clearReputationLinksForTarget(reputation, f.id);
      f.dialogueIrritation = Math.max(0, f.dialogueIrritation - 50);
      f.losingDefuseAttempted = false;
      f.combat.setAttackModeHeld(false);
      f.socialFocusTimer = 3.2;
      f.socialFocusTargetId = player.id;
      onApplyBrainOutcome(
        f,
        {
          nextMood: 'CALM',
          duration: 9.0,
          statusLabel: 'BROKEN UP',
          standDownTargetId: '*',
        },
        player
      );
      const replyPool = NPC_REPLIES[f.personality].BREAK_UP_FIGHT[i === 0 ? 'calm' : 'tense'];
      f.queueReply(
        0.34 + i * 0.48,
        pickDialogueLine(replyPool),
        'calm',
        f.personality === 'nervous' ? 'HANDS_UP' : 'CALM_PALMS',
        2.65
      );
    }
    return;
  }

  if (action === 'GREET' || action === 'SMALL_TALK') {
    const rapportGain = action === 'SMALL_TALK' ? 18 : 14;
    if (action === 'GREET') target.dialogueGreetCount++;
    target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport + rapportGain, -100, 100);
    target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 12);

    if (playerGesture === 'HANDSHAKE') {
      replyGesture = 'HANDSHAKE';
      replyTone = 'friendly';
      player.movement.stamina = Math.min(MAX_STAMINA, player.movement.stamina + 20);
      const nx = (tPos.x - pPos.x) / Math.max(0.1, dist);
      const nz = (tPos.z - pPos.z) / Math.max(0.1, dist);
      if (dist > 1.05) {
        player.movement.vel.x += nx * 1.1;
        player.movement.vel.z += nz * 1.1;
        target.movement.vel.x -= nx * 0.9;
        target.movement.vel.z -= nz * 0.9;
      }
      onSpawnImpactFx((pPos.x + tPos.x) * 0.5, tPos.y + 1.1, (pPos.z + tPos.z) * 0.5, 0.3);
    } else if (p === 'friendly') {
      replyGesture = action === 'GREET' ? 'WAVE' : 'CHEST_THUMP';
      replyTone = 'friendly';
    } else if (p === 'nervous') {
      replyGesture = action === 'GREET' ? 'WAVE' : 'SHRUG';
      replyTone = 'neutral';
    } else if (p === 'grumpy') {
      replyGesture = 'DISMISS';
      replyTone = 'neutral';
    } else {
      replyGesture = 'NOD';
      replyTone = 'neutral';
    }

    const replyPool = NPC_REPLIES[p][action][isTense ? 'tense' : 'calm'];
    target.queueReply(0.36, pickDialogueLine(replyPool), replyTone, replyGesture, 2.75);
    triggerNearbyGroupReactions(action, player, target, allNpcs, onApplyBrainOutcome);
    return;
  }

  if (action === 'DEFUSE') {
    if (!isFriendlyGroup && worldTime < target.betrayedTruceUntil) {
      target.queueReply(
        0.34,
        'Fool me once! Not falling for that cheap truce again!',
        'hostile',
        'THREATEN_FINGER',
        2.7
      );
      onApplyBrainOutcome(
        target,
        { nextMood: 'COMBAT', duration: 14.0, statusLabel: 'BETRAYED' },
        player
      );
      return;
    }

    target.dialogueDefuseCount++;
    const calmBonus =
      p === 'friendly' ? 52 : p === 'nervous' ? 46 : p === 'stoic' ? 42 : p === 'grumpy' ? 32 : 30;
    const wasInRealFight =
      !isFriendlyGroup &&
      (target.aiMood === 'COMBAT' ||
        target.aiMood === 'CONFRONTING' ||
        (worldTime > 0 && worldTime - target.lastHitByPlayerTime < 22.0) ||
        (target.timesKnockedOut > 0 && target.postKoPeaceTimer > 0));

    target.dialogueIrritation = Math.max(0, target.dialogueIrritation - calmBonus);
    target.dialogueFear = Math.max(0, target.dialogueFear - 38);
    target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport + 12, -100, 100);
    target.losingDefuseAttempted = false;
    target.combat.setAttackModeHeld(false);

    if (isFriendlyGroup) {
      const allyTargetId = target.aiTargetActorId ?? '*';
      if (target.aiTargetActorId) {
        clearReputationLinksForTarget(reputation, target.aiTargetActorId);
      }
      outcome = {
        nextMood: 'CALM',
        duration: 8.0,
        statusLabel: 'STANDING DOWN',
        standDownTargetId: allyTargetId,
      };
      replyGesture = 'NOD';
      replyTone = 'calm';
    } else {
      clearReputationLinksForTarget(reputation, target.id);
      if (wasInRealFight) {
        target.defusedAfterFightUntil = worldTime + 18.0;
        outcome = {
          nextMood: 'WARY',
          duration: 14.0,
          statusLabel: 'WATCHING YOU',
          standDownTargetId: target.id,
        };
        replyGesture = p === 'nervous' ? 'CALM_PALMS' : 'DISMISS';
        replyTone = 'calm';
      } else {
        outcome = {
          nextMood: 'CALM',
          duration: 8.0,
          statusLabel: 'CALMED DOWN',
          standDownTargetId: target.id,
        };
        replyGesture = p === 'nervous' ? 'CALM_PALMS' : p === 'grumpy' ? 'DISMISS' : 'NOD';
        replyTone = 'calm';
      }
    }

    const replyPool = NPC_REPLIES[p].DEFUSE[isTense ? 'tense' : 'calm'];
    target.queueReply(0.34, pickDialogueLine(replyPool), replyTone, replyGesture, 2.8);
    onApplyBrainOutcome(target, outcome, player);
    return;
  }

  if (action === 'DISMISS_NPC') {
    clearReputationLinksForTarget(reputation, target.id);
    target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 28);
    target.dialogueFear = Math.max(0, target.dialogueFear - 30);
    target.obeyTimer = 0;
    target.combat.setAttackModeHeld(false);
    outcome = {
      nextMood: 'CALM',
      duration: 9.0,
      statusLabel: 'WALKING AWAY',
      standDownTargetId: target.id,
    };
    replyGesture = p === 'nervous' ? 'HANDS_UP' : 'DISMISS';
    replyTone = p === 'nervous' ? 'scared' : 'calm';
    const replyPool = NPC_REPLIES[p].DISMISS_NPC[isTense ? 'tense' : 'calm'];
    target.queueReply(0.32, pickDialogueLine(replyPool), replyTone, replyGesture, 2.6);
    onApplyBrainOutcome(target, outcome, player);
    return;
  }

  if (action === 'ANTAGONIZE' || action === 'TAUNT') {
    if (action === 'TAUNT' && isFightContext) {
      for (let i = 0; i < fightParticipants.length; i++) {
        const f = fightParticipants[i];
        f.queueReply(
          0.36 + i * 0.44,
          i === 0 ? 'Stay outta this or you’re next!!' : 'Watch me drop this clown!!',
          'hostile',
          i === 0 ? 'THREATEN_FINGER' : 'CHEST_THUMP',
          2.4
        );
      }
      return;
    }

    target.dialogueAntagonizeCount++;
    const irriGain =
      action === 'TAUNT'
        ? p === 'proud'
          ? 46
          : p === 'grumpy'
          ? 42
          : p === 'stoic'
          ? 28
          : 22
        : p === 'proud'
        ? 40
        : p === 'grumpy'
        ? 36
        : p === 'stoic'
        ? 24
        : p === 'friendly'
        ? 22
        : 16;
    target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + irriGain, 0, 100);
    target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport - 22, -100, 100);

    if (action === 'ANTAGONIZE' && dist < 1.9) {
      applyPhysicalSocialPush(player, target, 1.85, false, onSpawnImpactFx);
      reputation.shovesAndBarges++;
    }

    if (p === 'nervous' && (target.dialogueAntagonizeCount >= 2 || (action === 'ANTAGONIZE' && dist < 1.85))) {
      outcome = { nextMood: 'SCARED', duration: 6.5, statusLabel: 'STARTLED' };
      replyGesture = 'HANDS_UP';
      replyTone = 'scared';
    } else if (
      (p === 'proud' || p === 'grumpy') &&
      (target.dialogueIrritation >= 64 || target.aiMood === 'CONFRONTING')
    ) {
      outcome = { nextMood: 'COMBAT', duration: 12.0, statusLabel: 'HOSTILE' };
      replyGesture = 'CHEST_THUMP';
      replyTone = 'hostile';
      if (dist < 1.85 && !isFriendlyGroup) {
        applyPhysicalSocialPush(target, player, 1.35, false, onSpawnImpactFx);
      }
    } else if (target.dialogueIrritation >= 30 || p === 'proud' || p === 'grumpy') {
      outcome = { nextMood: 'CONFRONTING', duration: 4.5, statusLabel: 'CONFRONTING' };
      replyGesture = p === 'proud' ? 'CHEST_THUMP' : 'POINT';
      replyTone = 'hostile';
    } else {
      outcome = { nextMood: 'WARY', duration: 4.0, statusLabel: 'ANNOYED' };
      replyGesture = p === 'stoic' ? 'DISMISS' : 'SHRUG';
      replyTone = 'neutral';
    }

    const replyPool = NPC_REPLIES[p][action][isTense || target.dialogueIrritation >= 45 ? 'tense' : 'calm'];
    target.queueReply(0.35, pickDialogueLine(replyPool), replyTone, replyGesture, 2.8);
    onApplyBrainOutcome(target, outcome, player);
    triggerNearbyGroupReactions(action, player, target, allNpcs, onApplyBrainOutcome);
    return;
  }

  if (action === 'THREATEN') {
    const targetsToThreaten = isFightContext ? fightParticipants : [target];
    for (let i = 0; i < targetsToThreaten.length; i++) {
      const th = targetsToThreaten[i];
      const tp = th.personality;
      const tFriendly = Boolean(th.groupId && th.groupId === player.groupId);
      th.dialogueThreatenCount++;
      const hpRatio = th.movement.health / Math.max(1, th.movement.maxHealth);
      const fearGain =
        tp === 'nervous' ? 46 : tp === 'friendly' ? 36 : tp === 'stoic' ? 24 : tp === 'grumpy' ? 20 : 16;
      const irriGain =
        tp === 'proud' ? 34 : tp === 'grumpy' ? 30 : tp === 'stoic' ? 20 : tp === 'friendly' ? 16 : 8;

      th.dialogueFear = THREE.MathUtils.clamp(th.dialogueFear + fearGain, 0, 100);
      th.dialogueIrritation = THREE.MathUtils.clamp(th.dialogueIrritation + irriGain, 0, 100);
      th.dialogueRapport = THREE.MathUtils.clamp(th.dialogueRapport - 30, -100, 100);

      if (th === target && dist < 1.95) {
        applyPhysicalSocialPush(player, th, 2.1, false, onSpawnImpactFx);
        reputation.shovesAndBarges++;
      }

      const intimidatingAura =
        th.dialogueFear +
        (player.settings.muscle - th.settings.muscle) * 0.35 +
        reputation.knockoutsCaused * 12 +
        (th.timesKnockedOut > 0 ? 22 : 0) +
        (isFightContext ? 18 : 0);

      const shouldFleeNow =
        tp === 'nervous' &&
        (th.dialogueThreatenCount >= 2 || hpRatio < 0.5 || th.dialogueFear >= 82);

      const shouldObey =
        !shouldFleeNow &&
        (tp === 'nervous' ||
          (tp === 'friendly' && !tFriendly && (intimidatingAura >= 34 || th.dialogueThreatenCount >= 2)) ||
          ((tp === 'stoic' || tp === 'grumpy' || tp === 'proud') &&
            (hpRatio < 0.72 ||
              th.timesKnockedOut > 0 ||
              intimidatingAura >= 54 ||
              (isFightContext && th.dialogueThreatenCount >= 1))));

      let thOutcome: SocialOutcome;
      let thGesture: GestureType;
      let thTone: ChatBubbleTone;

      if (shouldFleeNow) {
        thOutcome = {
          nextMood: 'SCARED',
          duration: 7.5,
          statusLabel: 'TERRIFIED',
          standDownTargetId: th.id,
        };
        thGesture = 'HANDS_UP';
        thTone = 'scared';
      } else if (shouldObey) {
        thOutcome = {
          nextMood: 'WARY',
          duration: 8.0,
          statusLabel: 'OBEYING',
          standDownTargetId: th.id,
        };
        thGesture = 'HANDS_UP';
        thTone = 'scared';
      } else if (tp === 'proud' || tp === 'grumpy') {
        if (th.dialogueThreatenCount >= 2 || th.aiMood === 'CONFRONTING' || th.dialogueIrritation >= 66) {
          thOutcome = { nextMood: 'COMBAT', duration: 13.0, statusLabel: 'HOSTILE' };
          thGesture = 'THREATEN_FINGER';
          thTone = 'hostile';
        } else {
          thOutcome = { nextMood: 'CONFRONTING', duration: 5.5, statusLabel: 'CONFRONTING' };
          thGesture = 'CHEST_THUMP';
          thTone = 'hostile';
        }
      } else if (th.dialogueThreatenCount >= 2 && th.dialogueIrritation >= 62 && !tFriendly) {
        thOutcome = { nextMood: 'COMBAT', duration: 10.0, statusLabel: 'HOSTILE' };
        thGesture = 'THREATEN_FINGER';
        thTone = 'hostile';
      } else {
        thOutcome = { nextMood: 'WARY', duration: 6.5, statusLabel: 'OBEYING' };
        thGesture = 'HANDS_UP';
        thTone = 'scared';
      }

      const pool = NPC_REPLIES[tp].THREATEN[shouldFleeNow || shouldObey ? 'tense' : 'calm'];
      th.queueReply(0.32 + i * 0.42, pickDialogueLine(pool), thTone, thGesture, 2.8);
      onApplyBrainOutcome(th, thOutcome, player);
    }

    if (!isFightContext) {
      triggerNearbyGroupReactions(action, player, target, allNpcs, onApplyBrainOutcome);
    }
  }
}

export function stepAutonomousNpcSocialAndCombat(
  brains: readonly NpcSocialBrainHandle[],
  player: PedActor,
  worldTime: number
): void {
  // 1. Resolve losing NPCs who tried to defuse against another NPC
  for (let i = 0; i < brains.length; i++) {
    const loser = brains[i].actor;
    if (
      loser.movement.wasted ||
      loser.aiStatusLabel !== 'TRYING TO DEFUSE' ||
      !loser.aiTargetActorId ||
      loser.aiTargetActorId === player.id
    ) {
      continue;
    }
    const winnerBrain = brains.find((b) => b.actor.id === loser.aiTargetActorId);
    if (!winnerBrain || winnerBrain.actor.movement.wasted) continue;
    const w = winnerBrain.actor;
    if (w.aiMood === 'COMBAT' && w.aiTargetActorId === loser.id) {
      const forgiveChance = w.groupId === 'ballas_crew' ? 0.52 : 0.84;
      if (Math.random() < forgiveChance) {
        winnerBrain.standDownFromTarget(loser.id, worldTime, false);
        if (w.bubbleTimer <= 0) {
          w.say(
            w.personality === 'proud'
              ? 'Yeah—walk away before I finish it.'
              : 'Alright, stay down then.',
            'calm',
            2.4
          );
          w.triggerGesture('DISMISS', 0.9, 0.9);
        }
      }
    }
  }

  // 2. Collect active combatants so nearby bystanders can react to fights
  const fighters: PedActor[] = [];
  for (let i = 0; i < brains.length; i++) {
    const a = brains[i].actor;
    if (a.movement.wasted || a.movement.ragdollState.active) continue;
    if (a.aiMood === 'COMBAT' || a.aiMood === 'CONFRONTING' || a.combat.punchTimer > 0) {
      fighters.push(a);
    }
  }
  if (!player.movement.wasted && (player.aiMood === 'COMBAT' || player.combat.punchTimer > 0)) {
    fighters.push(player);
  }

  // 3. Witness & peacemaker / heckler reactions when someone is fighting nearby
  if (fighters.length > 0) {
    for (let i = 0; i < brains.length; i++) {
      const b = brains[i];
      const w = b.actor;
      if (
        w.movement.wasted ||
        w.movement.ragdollState.active ||
        w.aiMood === 'COMBAT' ||
        w.aiMood === 'SCARED' ||
        w.aiMood === 'CORNERED' ||
        w.ambientChatCooldown > 0 ||
        w.bubbleTimer > 0
      ) {
        continue;
      }

      let nearestFighter: PedActor | null = null;
      let nearestDistSq = 110.25; // 10.5m witness radius
      for (let f = 0; f < fighters.length; f++) {
        const fighter = fighters[f];
        if (fighter === w) continue;
        const dx = fighter.movement.pos.x - w.movement.pos.x;
        const dy = fighter.movement.pos.y - w.movement.pos.y;
        const dz = fighter.movement.pos.z - w.movement.pos.z;
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > 3.24 && dSq < nearestDistSq) {
          nearestDistSq = dSq;
          nearestFighter = fighter;
        }
      }

      if (!nearestFighter) continue;

      w.ambientChatCooldown = 8.5 + Math.random() * 8.0;
      w.socialFocusTimer = 2.6;
      w.socialFocusTargetId = nearestFighter.id;

      if (w.personality === 'nervous') {
        w.say(pickDialogueLine(WITNESS_PANIC_LINES), 'scared', 2.4);
        w.triggerGesture('HANDS_UP', 1.0, 0.9);
      } else if (w.personality === 'friendly' || w.personality === 'stoic') {
        w.say(pickDialogueLine(WITNESS_DEFUSE_LINES), 'calm', 2.6);
        w.triggerGesture('CALM_PALMS', 1.05, 0.95);
        // Peacemaker can talk down hesitant confronting fighters (not mid-brawl gang wars)
        if (
          nearestFighter.role !== 'player' &&
          nearestFighter.aiMood === 'CONFRONTING' &&
          nearestFighter.groupId !== 'ballas_crew' &&
          Math.random() < 0.45
        ) {
          const fBrain = brains.find((x) => x.actor === nearestFighter);
          fBrain?.applySocialDialogueOutcome(
            { nextMood: 'CALM', duration: 6.0, statusLabel: 'TALKED DOWN' },
            player,
            worldTime
          );
          nearestFighter.queueReply(0.42, 'Alright, alright… walking away.', 'calm', 'NOD', 2.3);
        }
      } else {
        w.say(pickDialogueLine(WITNESS_HECKLE_LINES), 'hostile', 2.4);
        w.triggerGesture(w.personality === 'proud' ? 'CHEST_THUMP' : 'POINT', 0.95, 0.9);
      }
    }
  }

  // 4. Sidewalk NPC-to-NPC conversations (greet, antagonize, defuse) & self-talk
  for (let i = 0; i < brains.length; i++) {
    const brainA = brains[i];
    const a = brainA.actor;
    if (
      a.movement.wasted ||
      a.movement.ragdollState.active ||
      a.aiMood !== 'CALM' ||
      a.ambientChatCooldown > 0 ||
      a.bubbleTimer > 0
    ) {
      continue;
    }

    let paired = false;
    for (let j = i + 1; j < brains.length; j++) {
      const brainB = brains[j];
      const b = brainB.actor;
      if (
        b.movement.wasted ||
        b.movement.ragdollState.active ||
        b.aiMood !== 'CALM' ||
        b.ambientChatCooldown > 0 ||
        b.bubbleTimer > 0
      ) {
        continue;
      }

      const dx = b.movement.pos.x - a.movement.pos.x;
      const dy = Math.abs(b.movement.pos.y - a.movement.pos.y);
      const dz = b.movement.pos.z - a.movement.pos.z;
      if (dy > 1.2) continue;
      const dSq = dx * dx + dz * dz;
      if (dSq > 8.41 || dSq < 0.35) continue;

      paired = true;
      const rivalCrews =
        (a.groupId === 'player_grove' && b.groupId === 'ballas_crew') ||
        (a.groupId === 'ballas_crew' && b.groupId === 'player_grove');

      a.ambientChatCooldown = 12 + Math.random() * 11;
      b.ambientChatCooldown = 12 + Math.random() * 11;

      if (rivalCrews) {
        a.say(pickDialogueLine(AMBIENT_RIVAL_LINES), 'hostile', 2.4);
        a.triggerGesture('POINT', 0.95, 0.85);
        b.queueReply(0.45, pickDialogueLine(AMBIENT_RIVAL_LINES), 'hostile', 'THREATEN_FINGER', 2.4);
      } else if (
        (a.personality === 'proud' || a.personality === 'grumpy') &&
        b.groupId !== a.groupId &&
        Math.random() < 0.36
      ) {
        // Spontaneous sidewalk antagonize -> other NPC defuses or pushes back!
        a.say(pickDialogueLine(AMBIENT_ANTAGONIZE_LINES), 'hostile', 2.4);
        a.triggerGesture('POINT', 0.95, 0.9);
        if (b.personality === 'proud' || b.personality === 'grumpy') {
          b.queueReply(0.48, pickDialogueLine(AMBIENT_PUSHBACK_LINES), 'hostile', 'CHEST_THUMP', 2.4);
          if (Math.random() < 0.38) {
            brainA.applySocialDialogueOutcome(
              { nextMood: 'CONFRONTING', duration: 3.6, statusLabel: 'BEEFING' },
              b,
              worldTime
            );
            brainB.applySocialDialogueOutcome(
              { nextMood: 'CONFRONTING', duration: 3.6, statusLabel: 'BEEFING' },
              a,
              worldTime
            );
          }
        } else {
          b.queueReply(0.48, pickDialogueLine(AMBIENT_DEFUSE_REACT_LINES), 'calm', 'CALM_PALMS', 2.4);
        }
      } else {
        const gA: GestureType = a.personality === 'friendly' ? 'WAVE' : 'NOD';
        const gB: GestureType = b.personality === 'friendly' ? 'WAVE' : 'NOD';
        a.say(
          pickDialogueLine(AMBIENT_FRIENDLY_LINES),
          a.personality === 'friendly' ? 'friendly' : 'neutral',
          2.3
        );
        a.triggerGesture(gA, 0.95, 0.85);
        b.queueReply(
          0.48,
          pickDialogueLine(AMBIENT_FRIENDLY_LINES),
          b.personality === 'friendly' ? 'friendly' : 'neutral',
          gB,
          2.3
        );
      }
      break;
    }

    // 5. Self-talk monologue when walking alone
    if (!paired && Math.random() < 0.22) {
      a.ambientChatCooldown = 14 + Math.random() * 14;
      a.say(pickDialogueLine(SELF_TALK_LINES[a.personality]), 'neutral', 2.3);
      a.triggerGesture(a.personality === 'nervous' ? 'SHRUG' : 'NOD', 0.85, 0.75);
    }
  }
}
