import * as THREE from 'three';
import { MAX_STAMINA } from '../movement';
import {
  getGameLanguage,
  translateActorTitle,
  translateMoodLabel,
  translatePersonality,
  translatePromptOptionLabel,
} from '../i18n';
import {
  ChatBubbleTone,
  DialogueAction,
  DialogueMoodTone,
  DialoguePromptOption,
  DialoguePromptTelemetry,
  GestureType,
  NpcPersonality,
} from '../types';
import { isRivalGang, shortestAngleDiff } from './npcBrainState';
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
  'Telegraphed that from a mile away!',
  'You dropping your chin every time!',
  'Footwork’s sloppy—watch the hook!',
  'Thought you wanted smoke?!',
  'All talk—where’s that chin at?!',
  'Keep circling, I got all day!',
  'That guard’s full of holes, pal!',
];

export const PLAYER_KNOCKDOWN_LINES = [
  'Sit down on the concrete!',
  'Told you to keep your chin tucked!',
  'Hit the pavement, pal!',
  'Gravity check—stay down!',
  'Folded like cheap cardboard!',
  'Take a seat and think about it!',
  'That’ll rattle your teeth!',
  'Down you go—watch the curb!',
  'Catch your breath on the asphalt!',
];

export const PLAYER_KO_LINES = [
  'Lights out. Should’ve walked away.',
  'Night-night. Next time mind your business.',
  'And stay down!',
  'Sweet dreams on the sidewalk.',
  'Didn’t listen—now take a nap.',
  'Out cold. Somebody grab a pillow.',
  'That settles that argument.',
];

export const PLAYER_BLOCK_LINES = [
  'Too slow—blocked that clean!',
  'Gotta hit harder than that!',
  'Read you like a book!',
  'Nice try—right off the guard!',
  'All wrist, no snap—try again!',
  'Caught it on the forearms!',
  'Gonna break your knuckles on that guard!',
  'Saw that swing coming yesterday!',
  'Not getting through this shell!',
];

type DialogueCue =
  | 'greet_homie'
  | 'greet_ask'
  | 'greet_weather'
  | 'greet_passing'
  | 'talk_block_quiet'
  | 'talk_holding_down'
  | 'talk_day'
  | 'defuse_backing_off'
  | 'defuse_chill'
  | 'defuse_homie'
  | 'defuse_third_party_ally'
  | 'defuse_third_party_stranger'
  | 'breakup_split'
  | 'antag_stare'
  | 'antag_face'
  | 'antag_tough'
  | 'taunt_guard'
  | 'taunt_scared'
  | 'taunt_crowd'
  | 'threat_hands'
  | 'threat_move'
  | 'dismiss_leave'
  | 'order_follow'
  | 'order_stay'
  | 'order_sit'
  | 'order_stand'
  | 'order_hands_up'
  | 'order_hands_down'
  | 'order_stop'
  | 'rag_ease'
  | 'rag_okay'
  | 'rag_mock'
  | 'rag_staydown';

interface PlayerDialogueEntry {
  text: string;
  cue: DialogueCue;
}

const PLAYER_LINES: Record<
  DialogueAction,
  { friendly: PlayerDialogueEntry[]; default: PlayerDialogueEntry[] }
> = {
  GREET: {
    friendly: [
      { text: 'What’s good, homie? Stay sharp out here.', cue: 'greet_homie' },
      { text: 'All love on our block today, fam!', cue: 'greet_homie' },
      { text: 'Good seeing you out here—holding it down?', cue: 'greet_homie' },
      { text: 'Keep your head up, our block for life.', cue: 'greet_homie' },
      { text: 'Yo, how you feeling today, fam?', cue: 'greet_ask' },
      { text: 'Clean weather for patrolling the street, right?', cue: 'greet_weather' },
      { text: 'Just making the rounds—watch my six.', cue: 'greet_passing' },
      { text: 'Respect, homie—glad you’re on the corner.', cue: 'greet_homie' },
    ],
    default: [
      { text: 'Hey there. Nice sunny day out, isn’t it?', cue: 'greet_weather' },
      { text: 'How’s it going today? Doing alright?', cue: 'greet_ask' },
      { text: 'Afternoon. Just passing through—stay safe.', cue: 'greet_passing' },
      { text: 'Hey—hope your day’s starting off smooth.', cue: 'greet_ask' },
      { text: 'Clear skies today, huh? Can’t beat it.', cue: 'greet_weather' },
      { text: 'Evening, neighbor. Just out for a walk.', cue: 'greet_passing' },
      { text: 'How you holding up out here today?', cue: 'greet_ask' },
      { text: 'Just walking past—take it easy, partner.', cue: 'greet_passing' },
    ],
  },
  SMALL_TALK: {
    friendly: [
      { text: 'Block looking real quiet today—stay locked in.', cue: 'talk_block_quiet' },
      { text: 'You holding it down out here alright, homie?', cue: 'talk_holding_down' },
      { text: 'Need any backup on this corner, just say the word.', cue: 'talk_holding_down' },
      { text: 'Seen anybody shady sniffing around our street?', cue: 'talk_block_quiet' },
      { text: 'Hope you getting some rest between shifts, fam.', cue: 'talk_day' },
      { text: 'We running this whole avenue smooth today.', cue: 'talk_holding_down' },
      { text: 'Anybody been starting mess over here lately?', cue: 'talk_block_quiet' },
      { text: 'Long day on your feet, huh? Stay solid.', cue: 'talk_day' },
    ],
    default: [
      { text: 'Quiet afternoon around here, huh?', cue: 'talk_block_quiet' },
      { text: 'Seen anything crazy down the block today?', cue: 'talk_block_quiet' },
      { text: 'Hope your day’s treating you alright so far.', cue: 'talk_day' },
      { text: 'Standing out here all day must wear your knees out.', cue: 'talk_day' },
      { text: 'Seems peaceful enough on this side of town.', cue: 'talk_block_quiet' },
      { text: 'You work around this neighborhood or just hanging out?', cue: 'talk_holding_down' },
      { text: 'Whole street’s pretty calm right now—knock on wood.', cue: 'talk_block_quiet' },
      { text: 'Long week, huh? Ready for a break myself.', cue: 'talk_day' },
    ],
  },
  DEFUSE: {
    friendly: [
      { text: 'Whoa, easy homie—call it off, we’re good.', cue: 'defuse_homie' },
      { text: 'Relax, fam—stand down on this one for me.', cue: 'defuse_homie' },
      { text: 'Chill out, homie—no need to keep swinging.', cue: 'defuse_homie' },
      { text: 'Drop the hands for me, we got bigger things to worry about.', cue: 'defuse_homie' },
      { text: 'Ease up, partner—save your energy.', cue: 'defuse_homie' },
      { text: 'I got it handled, homie—step back.', cue: 'defuse_homie' },
    ],
    default: [
      { text: 'Whoa, easy now—I’m backing off. No trouble here.', cue: 'defuse_backing_off' },
      { text: 'Calm down, my hands are down. Walking back.', cue: 'defuse_backing_off' },
      { text: 'Hey, take a breath—nobody needs a fight today.', cue: 'defuse_chill' },
      { text: 'Relax, we’re cool—let’s both drop it.', cue: 'defuse_chill' },
      { text: 'Look, I’m stepping back. Keep the peace, alright?', cue: 'defuse_backing_off' },
      { text: 'Ease up a second—this ain’t worth catching charges.', cue: 'defuse_chill' },
      { text: 'Hold on, hold on—let’s just walk away clean.', cue: 'defuse_chill' },
      { text: 'Not trying to scrap with you—I’m backing up.', cue: 'defuse_backing_off' },
    ],
  },
  BREAK_UP_FIGHT: {
    friendly: [
      { text: 'Hey! Both of you—break it up right now!', cue: 'breakup_split' },
      { text: 'Stop swinging, everybody chill out!', cue: 'breakup_split' },
      { text: 'Whoa, split it up! Same block, quit fighting!', cue: 'breakup_split' },
      { text: 'Enough already! Put the hands down!', cue: 'breakup_split' },
    ],
    default: [
      { text: 'Hey! Break it up, both of you!', cue: 'breakup_split' },
      { text: 'Enough! Split it up before somebody drops!', cue: 'breakup_split' },
      { text: 'Whoa, stop fighting! Everybody step back!', cue: 'breakup_split' },
      { text: 'Chill out, both of you—walk different directions!', cue: 'breakup_split' },
      { text: 'Cut it out right now before this gets ugly!', cue: 'breakup_split' },
      { text: 'Save it! Break it up and catch your breath!', cue: 'breakup_split' },
    ],
  },
  ANTAGONIZE: {
    friendly: [
      { text: 'Man, you looking real foolish right now.', cue: 'antag_face' },
      { text: 'Quit talking sideways before I check you.', cue: 'antag_tough' },
      { text: 'Why you staring at me like you forgot my name?', cue: 'antag_stare' },
      { text: 'You always stand around looking that lost?', cue: 'antag_face' },
      { text: 'Watch that attitude before we got a problem.', cue: 'antag_tough' },
      { text: 'Thought you were tough—you looking real soft today.', cue: 'antag_tough' },
    ],
    default: [
      { text: 'You got a real punchable face, pal.', cue: 'antag_face' },
      { text: 'Quit staring at me like that or see what happens!', cue: 'antag_stare' },
      { text: 'Yeah? You look like all bark and zero bite.', cue: 'antag_tough' },
      { text: 'What are you gawking at?! Mind your eyes!', cue: 'antag_stare' },
      { text: 'You think you’re tough blocking the whole sidewalk?', cue: 'antag_tough' },
      { text: 'Man, you look ridiculous standing there.', cue: 'antag_face' },
      { text: 'Keep running that smirk and lose a tooth.', cue: 'antag_face' },
      { text: 'Everybody here knows you’re soft as butter.', cue: 'antag_tough' },
    ],
  },
  TAUNT: {
    friendly: [
      { text: 'That weak guard ain’t stopping nothing!', cue: 'taunt_guard' },
      { text: 'All that noise and still scared to swing!', cue: 'taunt_scared' },
      { text: 'Drop the fake tough act already!', cue: 'taunt_scared' },
      { text: 'Arms drooping already—what’s wrong, tired?', cue: 'taunt_guard' },
    ],
    default: [
      { text: 'You call that a guard? My grandma hits harder!', cue: 'taunt_guard' },
      { text: 'Keep dancing—you’re terrified to throw!', cue: 'taunt_scared' },
      { text: 'Talk all day, you still folding in two hits!', cue: 'taunt_scared' },
      { text: 'Hands low, chin high—begging to get clipped!', cue: 'taunt_guard' },
      { text: 'Yeah, let’s see which one of you clowns drops first!', cue: 'taunt_crowd' },
      { text: 'Swing already—stop wasting everybody’s air!', cue: 'taunt_scared' },
      { text: 'That stance looks crooked from over here!', cue: 'taunt_guard' },
      { text: 'Thought you wanted smoke—why you backing up?!', cue: 'taunt_scared' },
    ],
  },
  THREATEN: {
    friendly: [
      { text: 'Don’t test me right now. Step back.', cue: 'threat_move' },
      { text: 'Put your hands up and listen—don’t make me drop you.', cue: 'threat_hands' },
      { text: 'Get out of my face before I forget we’re cool.', cue: 'threat_move' },
      { text: 'Palms where I see ’em. Now.', cue: 'threat_hands' },
    ],
    default: [
      { text: 'Hands up and back off—don’t make me drop you!', cue: 'threat_hands' },
      { text: 'Get out of my way right now or eat asphalt!', cue: 'threat_move' },
      { text: 'Hands where I can see ’em. Step back!', cue: 'threat_hands' },
      { text: 'Keep your palms up and stay out of my path!', cue: 'threat_hands' },
      { text: 'One more step forward and I’m putting you to sleep!', cue: 'threat_move' },
      { text: 'Freeze right there—hands in the air!', cue: 'threat_hands' },
      { text: 'Clear the sidewalk before I clear it for you!', cue: 'threat_move' },
      { text: 'Do exactly what I say or hit the concrete!', cue: 'threat_hands' },
    ],
  },
  DISMISS_NPC: {
    friendly: [
      { text: 'Go on, catch a breather down the block.', cue: 'dismiss_leave' },
      { text: 'Take off for a bit, I got this corner.', cue: 'dismiss_leave' },
      { text: 'Head on down the street—catch you later.', cue: 'dismiss_leave' },
      { text: 'Go cool off somewhere else for a minute.', cue: 'dismiss_leave' },
    ],
    default: [
      { text: 'Get outta here. We’re done talking.', cue: 'dismiss_leave' },
      { text: 'Take a hike before I change my mind.', cue: 'dismiss_leave' },
      { text: 'Keep walking and don’t look back.', cue: 'dismiss_leave' },
      { text: 'Move along now. Beat it.', cue: 'dismiss_leave' },
      { text: 'Scram—find another corner to bother.', cue: 'dismiss_leave' },
      { text: 'Walk away while your legs still work.', cue: 'dismiss_leave' },
      { text: 'Clear out of here, now.', cue: 'dismiss_leave' },
      { text: 'Show’s over—go somewhere else.', cue: 'dismiss_leave' },
    ],
  },
  ORDER_FOLLOW: {
    friendly: [
      { text: 'Walk with me—stay right behind my shoulder.', cue: 'order_follow' },
      { text: 'Come on, follow my lead down the block.', cue: 'order_follow' },
    ],
    default: [
      { text: 'Follow me. Don’t fall behind or try anything.', cue: 'order_follow' },
      { text: 'Come with me—stay two steps behind my back.', cue: 'order_follow' },
      { text: 'You’re walking with me now. Keep pace.', cue: 'order_follow' },
    ],
  },
  ORDER_SIT: {
    friendly: [
      { text: 'Have a seat right there and catch a breath.', cue: 'order_sit' },
      { text: 'Squat down right there for a minute.', cue: 'order_sit' },
    ],
    default: [
      { text: 'Sit down right there on the curb. Now.', cue: 'order_sit' },
      { text: 'Get down low right where you are—sit!', cue: 'order_sit' },
      { text: 'Drop down and stay planted right there.', cue: 'order_sit' },
    ],
  },
  ORDER_HANDS_UP: {
    friendly: [
      { text: 'Keep your palms up where I see ’em.', cue: 'order_hands_up' },
    ],
    default: [
      { text: 'Keep both hands high in the air—don’t drop ’em!', cue: 'order_hands_up' },
      { text: 'Palms up above your shoulders! Keep ’em visible!', cue: 'order_hands_up' },
      { text: 'Put those hands straight up and keep ’em there!', cue: 'order_hands_up' },
    ],
  },
  ORDER_STOP: {
    friendly: [
      { text: 'Alright, you’re free to go. Stay cool.', cue: 'order_stop' },
    ],
    default: [
      { text: 'Alright, you’re off the hook. Go on about your day.', cue: 'order_stop' },
      { text: 'We’re done here—stop obeying and clear out.', cue: 'order_stop' },
      { text: 'You can relax now. Move along and stay out of trouble.', cue: 'order_stop' },
    ],
  },
  TOGGLE_TIE: {
    friendly: [
      { text: 'Hold still—wrapping the rope around your wrists.', cue: 'order_hands_up' },
    ],
    default: [
      { text: 'Wrists together—locking that rope tight.', cue: 'order_hands_up' },
      { text: 'Don’t squirm—securing your hands right now.', cue: 'order_hands_up' },
    ],
  },
};

const PLAYER_ORDER_TOGGLE_LINES = {
  stay: [
    { text: 'Hold up—stay right here and don’t move!', cue: 'order_stay' as DialogueCue },
    { text: 'Stop walking. Stay planted on this spot!', cue: 'order_stay' as DialogueCue },
  ],
  stand: [
    { text: 'Get back up on your feet. Slowly.', cue: 'order_stand' as DialogueCue },
    { text: 'Stand up—keep it steady.', cue: 'order_stand' as DialogueCue },
  ],
  handsDown: [
    { text: 'Alright, lower your hands—just stay sharp.', cue: 'order_hands_down' as DialogueCue },
    { text: 'You can drop your arms, stay right where you are.', cue: 'order_hands_down' as DialogueCue },
  ],
};

const PLAYER_THIRD_PARTY_DEFUSE_ALLY: PlayerDialogueEntry[] = [
  { text: 'Chill, I’m on your side—ease off them right now!', cue: 'defuse_third_party_ally' },
  { text: 'Hey, I got your back—leave ’em alone, let’s cool it!', cue: 'defuse_third_party_ally' },
  { text: 'Whoa, ease up on them—we’re good, save it!', cue: 'defuse_third_party_ally' },
  { text: 'Chill out, I’m with you—don’t waste energy on ’em!', cue: 'defuse_third_party_ally' },
];

const PLAYER_THIRD_PARTY_DEFUSE_STRANGER: PlayerDialogueEntry[] = [
  { text: 'Whoa, ease off them—nobody needs this today!', cue: 'defuse_third_party_stranger' },
  { text: 'Hey, step away from them—chill out, I’m right here!', cue: 'defuse_third_party_stranger' },
  { text: 'Leave them alone—let’s keep the street peaceful!', cue: 'defuse_third_party_stranger' },
  { text: 'Take a breath and let them walk—ain’t worth it!', cue: 'defuse_third_party_stranger' },
];

const PLAYER_RAGDOLL_LINES: Partial<Record<DialogueAction, PlayerDialogueEntry[]>> = {
  DEFUSE: [
    { text: 'Alright, ease up—stay down and catch your breath.', cue: 'rag_ease' },
    { text: 'We’re square. Take a second before you get up.', cue: 'rag_ease' },
    { text: 'Peace, peace—rest a beat, nobody’s stomping you.', cue: 'rag_ease' },
    { text: 'Hands off now—catch your wind on the ground.', cue: 'rag_ease' },
    { text: 'Fight’s over. Take your time getting back up.', cue: 'rag_ease' },
  ],
  SMALL_TALK: [
    { text: 'Whoa… rough fall. You alright down there?', cue: 'rag_okay' },
    { text: 'You good, or did the pavement win that round?', cue: 'rag_okay' },
    { text: 'Hey—everything still in one piece down there?', cue: 'rag_okay' },
    { text: 'Ouch, looked like a nasty spill. Need a hand?', cue: 'rag_okay' },
    { text: 'You breathing alright? That concrete hit loud.', cue: 'rag_okay' },
  ],
  TAUNT: [
    { text: 'How’s the concrete taste from down there?', cue: 'rag_mock' },
    { text: 'Look at you folded on the sidewalk!', cue: 'rag_mock' },
    { text: 'Should’ve stayed upright—enjoy the view!', cue: 'rag_mock' },
    { text: 'Sleeping on the job already?!', cue: 'rag_mock' },
    { text: 'Didn’t see that curb coming, huh, tough guy?', cue: 'rag_mock' },
  ],
  THREATEN: [
    { text: 'Stay right there on the ground! Don’t even try getting up!', cue: 'rag_staydown' },
    { text: 'Keep your hands visible when you stand—understand me?!', cue: 'rag_staydown' },
    { text: 'Don’t move a muscle or I’m putting you right back down!', cue: 'rag_staydown' },
    { text: 'Stay flat on that pavement till I walk away!', cue: 'rag_staydown' },
    { text: 'Try getting up fast and see what happens!', cue: 'rag_staydown' },
  ],
};

const NPC_RAGDOLL_CUE_REPLIES: Record<
  NpcPersonality,
  Record<'rag_ease' | 'rag_okay' | 'rag_mock' | 'rag_staydown', { calm: string[]; tense: string[] }>
> = {
  friendly: {
    rag_ease: {
      calm: [
        'Ugh… thanks for easing off… catching my breath…',
        'Appreciate you calling it… ribs are sore as hell…',
        'Yeah… we’re square… give me a moment…',
      ],
      tense: [
        'Argh… alright, alright—taking a breather here…',
        'Thanks for holding back… I’m not getting up swinging…',
      ],
    },
    rag_okay: {
      calm: [
        'Ugh… nothing broken, just knocked the wind out…',
        'Pavement definitely won that one… I’ll be alright…',
        'Oof… dizzy as heck, thanks for checking though…',
      ],
      tense: [
        'My back hurts like crazy… just need a second…',
        'Still breathing… barely… rough spill…',
      ],
    },
    rag_mock: {
      calm: [
        'Man, come on—don’t kick a guy while he’s down!',
        'Seriously?! At least let me stand up first!',
      ],
      tense: [
        'Shut up… cheap shot laughing at somebody down!',
        'Yeah, hilarious… my hip’s killing me…',
      ],
    },
    rag_staydown: {
      calm: [
        'Okay!! Hands up, I’m staying flat—just chill!',
        'I ain’t moving! Stay cool—I’m staying down!',
      ],
      tense: [
        'Alright!! Staying right here—don’t stomp me!!',
        'Hands visible! I hear you loud and clear!!',
      ],
    },
  },
  nervous: {
    rag_ease: {
      calm: [
        'Thank you!! I’m staying right here—I won’t fight!!',
        'Owww… thank goodness… please just let me breathe…',
      ],
      tense: [
        'Please don’t hit me again!! I’m staying down!!',
        'Thank you for stopping!! My heart’s pounding…',
      ],
    },
    rag_okay: {
      calm: [
        'M-my shoulder hurts… I think I’ll just lie here…',
        'No, pavement definitely won… everything spins…',
      ],
      tense: [
        'Owww… everything aches… please don’t step closer…',
        'Still alive… barely… that fall terrified me…',
      ],
    },
    rag_mock: {
      calm: [
        'Stop laughing at me!! Everything hurts right now!!',
        'Why are you mocking me?! Go away!!',
      ],
      tense: [
        'Please leave me alone!! Stop yelling over me!!',
        'I’m already hurt—what more do you want?!',
      ],
    },
    rag_staydown: {
      calm: [
        'I’m staying down!! I swear—not moving a muscle!!',
        'Hands up!! Please don’t hurt me—I’m staying flat!!',
      ],
      tense: [
        'Yes sir!! Not getting up!! Stay back please!!',
        'I promise I won’t move!! Don’t kick me!!',
      ],
    },
  },
  proud: {
    rag_ease: {
      calm: [
        'Ghhk… alright, smart keeping it fair. Give me a second…',
        'Tch… fair enough. Catching my wind here…',
      ],
      tense: [
        'Hmph… don’t expect a thank-you. Just back up a step…',
        'Yeah, yeah… calling truce while I’m down…',
      ],
    },
    rag_okay: {
      calm: [
        'Tch… lucky trip. Nothing’s broke, just bruised pride…',
        'Floor’s cold, that’s all… I’ve taken worse…',
      ],
      tense: [
        'Worry about yourself… I’ll get up on my own…',
        'Still breathing fine… wait till I find my footing…',
      ],
    },
    rag_mock: {
      calm: [
        'Shut your mouth… wait till I’m back on my feet!',
        'Tastes like asphalt and a future rematch, clown!',
      ],
      tense: [
        'Talk all you want while I’m down—coward!',
        'Keep laughing! Remember this moment when I stand up!',
      ],
    },
    rag_staydown: {
      calm: [
        'Ugh… alright, alright! Back off—I hear you…',
        'Tch… smart enough not to rush from the floor. Hands clear.',
      ],
      tense: [
        'Fine!! Staying put for a second—quit barking!',
        'Alright!! You got the drop—keeping my palms up!',
      ],
    },
  },
  stoic: {
    rag_ease: {
      calm: [
        'Understood. Catching my breath here.',
        'Fair enough. Give me a few seconds.',
      ],
      tense: [
        'Knocked the wind out of me. Staying put.',
        'Alright. Hands clear—no sudden moves.',
      ],
    },
    rag_okay: {
      calm: [
        'Ribs took a knock. Nothing broken.',
        'Concrete wins most rounds. I’ll walk it off.',
      ],
      tense: [
        'Breathing’s fine. Just waiting out the spin.',
        'Took harder spills before. Give me a moment.',
      ],
    },
    rag_mock: {
      calm: [
        'Enjoy the view while it lasts.',
        'Cheap talk over a downed man.',
      ],
      tense: [
        'Keep yapping. Won’t stay down forever.',
        'Laugh now. We’ll see when I stand.',
      ],
    },
    rag_staydown: {
      calm: [
        'Smart enough not to push it. Staying down.',
        'Understood. Hands visible.',
      ],
      tense: [
        'Staying flat. No reason to eat another boot.',
        'Message received. Keeping still.',
      ],
    },
  },
  grumpy: {
    rag_ease: {
      calm: [
        'Owww, my damn hip… yeah, appreciate the pause…',
        'Ughh… concrete’s harder than it looks… give me a beat…',
      ],
      tense: [
        'Fine, fine—keep your boots off me while I breathe…',
        'Hmph… at least you got some manners left…',
      ],
    },
    rag_okay: {
      calm: [
        'Do I LOOK alright?! My whole back’s screaming!',
        'Pavement definitely won, smartass—go find a paramedic!',
      ],
      tense: [
        'Everything hurts—quit standing over me asking dumb questions!',
        'Spine feels like gravel… leave me be!',
      ],
    },
    rag_mock: {
      calm: [
        'Laugh it up, jerk—tastes like dirt and a bad Tuesday!',
        'Wait till my knees stop shaking, loudmouth!',
      ],
      tense: [
        'Shut that trap before I drag you down here with me!',
        'Real brave cracking jokes over a guy’s bad hip!',
      ],
    },
    rag_staydown: {
      calm: [
        'Alright, alright!! Quit yelling, I’m staying right here!',
        'Hands are where you can see ’em—stop barking!',
      ],
      tense: [
        'Not moving!! Damn floor’s stuck to me anyway!!',
        'Okay!! Staying down—get your boot out my face!!',
      ],
    },
  },
};

type CueReplyPool = Partial<Record<DialogueCue, { calm: string[]; tense: string[] }>>;

const NPC_CUE_REPLIES: Record<NpcPersonality, CueReplyPool> = {
  friendly: {
    greet_homie: {
      calm: [
        'All love, homie! Good seeing you holding the block down!',
        'You already know—solid out here, fam!',
        'Right back at you! Stay locked in today!',
      ],
      tense: [
        'Yeah, we good homie—glad you pulled up.',
        'Appreciate the love—just staying alert right now.',
      ],
    },
    greet_ask: {
      calm: [
        'Doing pretty solid today, thanks for asking!',
        'Can’t complain at all—feeling good out here!',
        'Living the dream, partner! Hope you’re good too!',
      ],
      tense: [
        'Hanging in there—just keeping my head on straight.',
        'Been better, honestly, but glad you asked.',
      ],
    },
    greet_weather: {
      calm: [
        'Gorgeous day out! Can’t beat sunshine like this!',
        'Right? Clear skies all morning—perfect walking weather!',
      ],
      tense: [
        'Nice weather, yeah—just hoping the street stays calm too.',
      ],
    },
    greet_passing: {
      calm: [
        'You stay safe too, neighbor! Take care out there!',
        'Always good seeing friendly faces passing through!',
      ],
      tense: [
        'Watch yourself walking down this stretch, alright?',
      ],
    },
    talk_block_quiet: {
      calm: [
        'Super peaceful so far—haven’t seen any drama today!',
        'Quiet as a Sunday morning! Hopefully stays that way!',
      ],
      tense: [
        'Heard folks arguing earlier, but nothing major yet.',
      ],
    },
    talk_holding_down: {
      calm: [
        'Got this corner locked down, fam—good knowing you’re nearby!',
        'Holding it steady! Holler if you ever need a hand!',
      ],
      tense: [
        'Doing my best to keep the peace around here.',
      ],
    },
    talk_day: {
      calm: [
        'Day’s treating me real kind so far—thank you!',
        'Feet are a little tired, nothing a good stretch can’t fix!',
      ],
      tense: [
        'Long shift honestly, trying not to let stress get to me.',
      ],
    },
    defuse_homie: {
      calm: ['Say less, homie—standing down right now!', 'Gotcha, fam—dropping it for you!'],
      tense: ['Alright, I hear you! Backing off for you, homie!'],
    },
    defuse_backing_off: {
      calm: ['No worries at all—we’re square, go ahead!', 'All good, appreciate you stepping back!'],
      tense: ['Okay, good—hands down on both sides. Stay back a bit.'],
    },
    defuse_chill: {
      calm: ['Yeah, you’re right—ain’t worth fighting over!', 'Deep breath taken. We’re cool!'],
      tense: ['Alright, alright… cooling off. Just don’t swing again.'],
    },
    defuse_third_party_ally: {
      calm: ['Appreciate you having my back—I’ll let ’em go!', 'Alright, since you’re with me, I’m easing off ’em!'],
      tense: ['Yeah, okay—thanks for backing me up. Letting it drop!'],
    },
    defuse_third_party_stranger: {
      calm: ['You’re right—backing off them now, no need for this!', 'Fair enough, walking away from ’em!'],
      tense: ['Alright, okay! Letting them go—thanks for stepping in!'],
    },
    breakup_split: {
      calm: ['Good call—dropping it right now!', 'Yeah, you’re right—stepping away from this!'],
      tense: ['Alright, alright—stopping! Tell them to chill too!'],
    },
    antag_stare: {
      calm: ['Whoa—wasn’t staring at you like that, my bad!', 'Hey, just looking down the street—relax!'],
      tense: ['Man, look wherever I want if you’re in my face!'],
    },
    antag_face: {
      calm: ['Whoa, what’s got into you talking like that?!', 'C’mon man, why the cheap insults?!'],
      tense: ['Don’t keep running your mouth like that, seriously!'],
    },
    antag_tough: {
      calm: ['Nobody’s trying to act tough—thought we were cool!', 'Hey, why you coming at me sideways?!'],
      tense: ['Keep pushing me and find out I ain’t soft!'],
    },
    taunt_guard: {
      calm: ['Man, why you criticizing my stance?! Back off!'],
      tense: ['Keep talking trash about my hands and watch!'],
    },
    taunt_scared: {
      calm: ['I’m not scared, I just don’t want stupid trouble!'],
      tense: ['Stop baiting me before we both regret it!'],
    },
    threat_hands: {
      calm: ['Whoa—hands are up! Look, palms open—chill!', 'Easy! Hands up, stepping right back!'],
      tense: ['Alright!! Palms up, I’m listening—don’t swing!'],
    },
    threat_move: {
      calm: ['Stepping right outta your way—no problem!', 'I’m moving, I’m moving—take the sidewalk!'],
      tense: ['Okay!! Clearing out—take it easy!'],
    },
    dismiss_leave: {
      calm: ['Sure thing, heading down the block now!', 'Alright, catch you later then!'],
      tense: ['Yeah, yeah—I’m walking away right now!'],
    },
    order_follow: {
      calm: ['Right behind you—staying close.', 'Gotcha, following right along!'],
      tense: ['Okay, okay—walking right behind you!'],
    },
    order_stay: {
      calm: ['Holding right here—not moving an inch.', 'Standing right on this spot!'],
      tense: ['Staying put! Not budging!'],
    },
    order_sit: {
      calm: ['Sitting down—staying nice and calm.', 'Alright, dropping into a crouch right here!'],
      tense: ['Okay!! Sitting right down—don’t swing!'],
    },
    order_stand: {
      calm: ['Standing back up slowly—no sudden moves.', 'Up on my feet, hands clear!'],
      tense: ['Getting up nice and slow!!'],
    },
    order_hands_up: {
      calm: ['Hands straight up—keeping ’em visible!', 'Palms high, just like you asked!'],
      tense: ['Both hands in the air!! Look!!'],
    },
    order_hands_down: {
      calm: ['Lowering my hands—staying right here.', 'Appreciate that, arms were getting heavy.'],
      tense: ['Dropping ’em slowly—staying calm!'],
    },
    order_stop: {
      calm: ['Appreciate it—heading on out now.', 'Thanks for letting me go—stay safe!'],
      tense: ['Thank you!! Walking away clean!'],
    },
  },
  nervous: {
    greet_homie: {
      calm: ['Oh—hey! Glad we’re on the same side out here!', 'Hi fam! Keeping my eyes open like you said!'],
      tense: ['H-hey! Please don’t sneak up on me like that!'],
    },
    greet_ask: {
      calm: ['Oh! D-doing okay mostly… just staying out of trouble!', 'Pretty good! Trying to keep my nerves steady!'],
      tense: ['Honestly kinda stressed—street’s been loud today!'],
    },
    greet_weather: {
      calm: ['Y-yeah, super nice weather! Good day for a quiet walk!', 'Right? Sunshine helps calm the mood around here!'],
      tense: ['Nice sun, yeah—just wish the block felt safer!'],
    },
    greet_passing: {
      calm: ['Thank you! Stay safe walking down the avenue too!', 'Just passing through myself—have a peaceful day!'],
      tense: ['Phew—glad you’re just passing through!'],
    },
    talk_block_quiet: {
      calm: ['Yeah, super quiet! Please don’t jinx it though…', 'Nothing crazy yet—knock on wood!!'],
      tense: ['Thought I heard shouting earlier, made my heart jump!'],
    },
    talk_holding_down: {
      calm: ['Just trying to get home in one piece, honestly!', 'N-no backup needed, just keeping my head down!'],
      tense: ['I’m definitely not built for street patrol, man…'],
    },
    talk_day: {
      calm: ['Could be worse! Just ready to lock my front door later!', 'Feet hurt a little, mostly just want a quiet evening!'],
      tense: ['Long day… everybody walks around here looking angry…'],
    },
    defuse_backing_off: {
      calm: ['Whew!! Thank you—I’m backing off too!', 'Okay, hands down! Glad you stepped back!'],
      tense: ['Thank goodness!! Keeping space, please don’t swing!!'],
    },
    defuse_chill: {
      calm: ['Yes!! Please, nobody needs a fight—thank you!', 'Taking a deep breath… whew, we’re cool!'],
      tense: ['Okay!! Calming down—stay over there though!'],
    },
    defuse_third_party_stranger: {
      calm: ['Thank goodness you stepped in—I didn’t wanna fight!', 'Stopping right now!! They came at me first!!'],
      tense: ['Okay!! Backing away from them—please stop them too!!'],
    },
    breakup_split: {
      calm: ['Yes, stopping right now!! Thank you!!', 'I didn’t even want this fight—backing off!!'],
      tense: ['Okay!! I’m quitting—make sure they stop too!!'],
    },
    antag_stare: {
      calm: ['S-sorry!! I wasn’t staring at you, I swear!!', 'My eyes just wandered—please don’t get mad!!'],
      tense: ['I’m looking away! Leave me alone!!'],
    },
    antag_face: {
      calm: ['H-hey, why would you say that?! I didn’t do anything!', 'Please don’t hit my face—I’m just walking!!'],
      tense: ['Stop picking on me!! Get away!!'],
    },
    antag_tough: {
      calm: ['I’m not blocking anything! Here—walk right past!', 'I never claimed to be tough!!'],
      tense: ['Stay back! Don’t come any closer!!'],
    },
    taunt_guard: {
      calm: ['I don’t even know how to fight!! Leave me alone!'],
      tense: ['Please don’t swing at me!!'],
    },
    taunt_scared: {
      calm: ['Yes I’m scared—I don’t want to fight anyone!!'],
      tense: ['Stop yelling at me!! Help!!'],
    },
    threat_hands: {
      calm: ['Okay, okay!! Both hands up—look!! Don’t hurt me!', 'Palms in the air!! Doing whatever you say!'],
      tense: ['Hands are up!! Please let me go—I’m obeying!!'],
    },
    threat_move: {
      calm: ['Moving!! Getting right outta your way!!', 'Clearing the sidewalk right now—sorry!!'],
      tense: ['I’m running!! Please don’t chase me!!'],
    },
    dismiss_leave: {
      calm: ['Yes sir!! Walking away fast right now!', 'Thank you—I’m leaving immediately!'],
      tense: ['Going!! I’m gone, I’m gone!!'],
    },
    order_follow: {
      calm: ['Okay!! Following right behind you—don’t hurt me!'],
      tense: ['Y-yes sir!! Staying right on your heels!!'],
    },
    order_stay: {
      calm: ['Stopping!! Not moving a single muscle!!'],
      tense: ['Frozen right here!! I promise!!'],
    },
    order_sit: {
      calm: ['Sitting down!! Down low right now!!'],
      tense: ['Getting down!! Please don’t kick me!!'],
    },
    order_stand: {
      calm: ['Standing up super slow!! Look, empty hands!!'],
      tense: ['Getting up gently!! Don’t hit me!!'],
    },
    order_hands_up: {
      calm: ['Hands sky high!! Holding ’em right up!!'],
      tense: ['All the way up!! See?!'],
    },
    order_hands_down: {
      calm: ['Okay—putting my arms down slowly…'],
      tense: ['Dropping my hands gently…'],
    },
    order_stop: {
      calm: ['Oh thank goodness!! Leaving right now!!'],
      tense: ['Thank you!! Running straight down the block!!'],
    },
  },
  proud: {
    greet_homie: {
      calm: ['Respect. Nobody holds this block down like us.', 'Good seeing you up—keep your chin high, fam.'],
      tense: ['Yeah, what’s good. Stay sharp—eyes watching.'],
    },
    greet_ask: {
      calm: ['Doing better than most out here. Keep stepping smart.', 'Solid as iron. How about yourself?'],
      tense: ['I handle my own. Watch your tone if you’re testing me.'],
    },
    greet_weather: {
      calm: ['Sun’s shining on real ones today.', 'Weather’s fine—just keep the fakes off my sidewalk.'],
      tense: ['Save the weather report.'],
    },
    greet_passing: {
      calm: ['Keep moving smooth then. Respect.', 'Walk smart through here and we got no issue.'],
      tense: ['Yeah—keep passing through then.'],
    },
    talk_block_quiet: {
      calm: ['Quiet ’cause folks know better than to test this block.', 'Been calm—anybody acts crazy, I handle it.'],
      tense: ['Too many talkers lately, nobody stepping up.'],
    },
    talk_holding_down: {
      calm: ['Always holding it down. Nobody runs this corner like me.', 'Don’t need backup—got it locked—though respect for checking.'],
      tense: ['I can handle my own square foot, thanks.'],
    },
    talk_day: {
      calm: ['Grind never stops—staying sharp all day.', 'Good day when nobody wastes my time.'],
      tense: ['Save the small talk—stay alert.'],
    },
    defuse_homie: {
      calm: ['Tch… alright, dropping it only ’cause you asked, fam.', 'Respect—standing down on your word.'],
      tense: ['Fine, fam—but they lucky you stepped in.'],
    },
    defuse_backing_off: {
      calm: ['Yeah, smart move backing off before it got ugly.', 'Good choice keeping distance. Walk away.'],
      tense: ['Hmph. Alright, we pause—one twitch and we’re back on.'],
    },
    defuse_chill: {
      calm: ['Lucky I’m feeling generous today. Move along.', 'Fine—dropping it. Don’t confuse chill with soft.'],
      tense: ['Calling peace? Alright—I’m keeping eyes on you.'],
    },
    defuse_third_party_ally: {
      calm: ['Tch… alright, since you got my back I’ll let ’em breathe.', 'Only easing off ’cause we roll together!'],
      tense: ['Fine—they owe you one for stepping in!'],
    },
    defuse_third_party_stranger: {
      calm: ['Tch… lucky you stepped up for ’em. Walking away.', 'Fine—fight’s paused, tell ’em stay outta my face.'],
      tense: ['Don’t tell me who to check—though alright, dropping it.'],
    },
    breakup_split: {
      calm: ['Tch… alright, only dropping it ’cause you stepped in!', 'Fine—show’s over for now.'],
      tense: ['Alright! Tell that clown not to look back!'],
    },
    antag_stare: {
      calm: ['I’ll look wherever the hell I please—got a problem?!', 'Who you telling where to look, clown?!'],
      tense: ['Keep staring back and test your chin!'],
    },
    antag_face: {
      calm: ['Say that closer to my face and see whose jaw breaks!', 'Oh, you think you tough cracking jokes?!'],
      tense: ['That’s it—square up right now, loudmouth!'],
    },
    antag_tough: {
      calm: ['All bark?! Come find out what these hands feel like!', 'Don’t throw the word soft unless you swinging!'],
      tense: ['You asked for this smoke, fool!'],
    },
    taunt_guard: {
      calm: ['My guard’s dropped fools heavier than you!'],
      tense: ['Come test this guard then, loudmouth!'],
    },
    taunt_scared: {
      calm: ['Scared?! I’m right here—step into range!'],
      tense: ['Put ’em up and see who folds in two hits!'],
    },
    threat_hands: {
      calm: ['You ain’t putting nobody’s hands up around here!', 'Check your tone before I check your jaw!'],
      tense: ['Alright, alright!! Hands up—take it easy, you got it!'],
    },
    threat_move: {
      calm: ['Public street—you move around ME!', 'Ain’t stepping aside for nobody barking orders!'],
      tense: ['Fine!! Stepping aside—don’t push your luck!'],
    },
    dismiss_leave: {
      calm: ['Don’t act like you’re dismissing me. I leave when I want.', 'Yeah, whatever—I got better places to be anyway.'],
      tense: ['Fine. Watch your back next time we cross paths.'],
    },
    order_follow: {
      calm: ['Tch… walking behind you. Don’t push your luck.'],
      tense: ['Fine, leading the way—let’s make this quick.'],
    },
    order_stay: {
      calm: ['Standing right here. Quit barking.'],
      tense: ['Holding this spot. Happy?'],
    },
    order_sit: {
      calm: ['Tch… squatting down. Don’t get comfortable.'],
      tense: ['Fine, dropping low—watch yourself!'],
    },
    order_stand: {
      calm: ['Standing back up. Knees needed a break anyway.'],
      tense: ['On my feet. Now what?'],
    },
    order_hands_up: {
      calm: ['Hands up. Don’t act like I’m scared.'],
      tense: ['Palms up—quit yelling already!'],
    },
    order_hands_down: {
      calm: ['Arms down. Smarter than holding ’em up all day.'],
      tense: ['Dropping my hands—stay back though.'],
    },
    order_stop: {
      calm: ['About time. Catch you around.'],
      tense: ['Hmph. Remember I won’t forget this.'],
    },
  },
  stoic: {
    greet_homie: {
      calm: ['Respect. Keep your head on a swivel.', 'Good seeing you. Block’s steady.'],
      tense: ['Stay sharp. Trouble’s close today.'],
    },
    greet_ask: {
      calm: ['Steady enough. Stay observant out here.', 'Doing fine. Keep moving smart.'],
      tense: ['Managing. Keep your distance.'],
    },
    greet_weather: {
      calm: ['Clear day. Good visibility down the street.', 'Good weather. Keeps things calm.'],
      tense: ['Weather’s fine. People aren’t.'],
    },
    greet_passing: {
      calm: ['Safe passage. Carry on.', 'Nod. Keep moving clean.'],
      tense: ['Keep walking and stay clear of trouble.'],
    },
    talk_block_quiet: {
      calm: ['Quiet so far. Best we keep it that way.', 'Nothing worth reporting. Peaceful afternoon.'],
      tense: ['Saw a couple hotheads earlier. Stay ready.'],
    },
    talk_holding_down: {
      calm: ['Holding it steady. No help needed.', 'Corner’s handled. Stay sharp.'],
      tense: ['Managing fine on my own.'],
    },
    talk_day: {
      calm: ['Long shift, nothing I can’t handle.', 'Same block, another day. Stay focused.'],
      tense: ['Not in the mood for small talk.'],
    },
    defuse_homie: {
      calm: ['Understood. Standing down.', 'Say less. Dropping it.'],
      tense: ['Alright. On your call—backing off.'],
    },
    defuse_backing_off: {
      calm: ['Understood. Keep backing up and carry on.', 'Good. Hands down, no issue.'],
      tense: ['Fair enough. Stay where I can see you.'],
    },
    defuse_chill: {
      calm: ['Cooler heads win. Walking off.', 'Agreed. No point swinging over nothing.'],
      tense: ['Fine. Peace—don’t try anything slick.'],
    },
    defuse_third_party_ally: {
      calm: ['Understood. Calling it off since you’re with me.', 'Fair point. Letting them go.'],
      tense: ['Alright. Leaving them alone—back me up if they jump.'],
    },
    defuse_third_party_stranger: {
      calm: ['Fair point. Stepping back from them.', 'Understood. Not worth the noise.'],
      tense: ['Dropping it. Tell them to walk away too.'],
    },
    breakup_split: {
      calm: ['Good timing. Calling it off.', 'Understood. Stepping back from this.'],
      tense: ['Fine. Both guards down.'],
    },
    antag_stare: {
      calm: ['Just watching the street. Find someone else to bother.', 'Not staring. Keep moving.'],
      tense: ['Keep pushing and I’ll put you down.'],
    },
    antag_face: {
      calm: ['Empty noise doesn’t impress me.', 'You’re wasting both our time.'],
      tense: ['Last warning. Step off.'],
    },
    antag_tough: {
      calm: ['Talk is cheap. Prove nothing to me.', 'Save the tough routine.'],
      tense: ['Keep barking and test your balance.'],
    },
    taunt_guard: {
      calm: ['Talk is cheap. Guard works fine.'],
      tense: ['Step in range and test it yourself.'],
    },
    taunt_scared: {
      calm: ['Patience isn’t fear. Remember that.'],
      tense: ['Less barking. More breathing room.'],
    },
    threat_hands: {
      calm: ['Don’t bluff what you can’t finish.', 'Careful. I don’t flinch easy.'],
      tense: ['Alright—hands up. Not worth dying over.'],
    },
    threat_move: {
      calm: ['Don’t bark orders at me.', 'I’ll step aside when I choose.'],
      tense: ['Stepping aside. Don’t push your luck.'],
    },
    dismiss_leave: {
      calm: ['Fine. Moving along.', 'Understood.'],
      tense: ['Smart choice ending this cleanly.'],
    },
    order_follow: {
      calm: ['Understood. Following two paces back.'],
      tense: ['Keeping pace behind you.'],
    },
    order_stay: {
      calm: ['Understood. Holding position here.'],
      tense: ['Standing still.'],
    },
    order_sit: {
      calm: ['Dropping down as ordered.'],
      tense: ['Sitting low. No sudden moves.'],
    },
    order_stand: {
      calm: ['Standing up slowly.'],
      tense: ['Back on my feet. Hands visible.'],
    },
    order_hands_up: {
      calm: ['Hands raised cleanly.'],
      tense: ['Palms up and clear.'],
    },
    order_hands_down: {
      calm: ['Lowering my hands.'],
      tense: ['Hands down. Standing ready.'],
    },
    order_stop: {
      calm: ['Understood. Moving along now.'],
      tense: ['Fair enough. Stepping off.'],
    },
  },
  grumpy: {
    greet_homie: {
      calm: ['Yeah, yeah—what’s good. Keep your eyes peeled.', 'At least somebody on our crew says hello.'],
      tense: ['Don’t start bothering me now, homie.'],
    },
    greet_ask: {
      calm: ['Back hurts, feet hurt—aside from that, peachy.', 'Surviving. Make whatever you want quick.'],
      tense: ['Lousy till you walked up—what do you want?!'],
    },
    greet_weather: {
      calm: ['Too damn bright out here if you ask me.', 'Yeah, sunny—still gotta stand on concrete all day.'],
      tense: ['Who cares about the weather?! Keep walking!'],
    },
    greet_passing: {
      calm: ['Good—keep passing right on through then.', 'Yeah, stay safe, keep moving.'],
      tense: ['Don’t stop here—keep walking!'],
    },
    talk_block_quiet: {
      calm: ['Quiet until loudmouths show up. Keep it peaceful.', 'Too quiet—usually means some fool’s about to start mess.'],
      tense: ['Whole block’s annoying today!'],
    },
    talk_holding_down: {
      calm: ['Been standing on this sidewalk longer than you—I’m fine.', 'Unless you brought coffee, I don’t need backup.'],
      tense: ['Don’t need a babysitter!'],
    },
    talk_day: {
      calm: ['Slow, hot, and everybody walks too slow.', 'Long week, pal. Don’t add to my headache.'],
      tense: ['Save your breath—ain’t in a chatty mood!'],
    },
    defuse_homie: {
      calm: ['Tch… fine, standing down for you.', 'Alright, alright—dropping it!'],
      tense: ['Only ’cause you’re my crew—backing off!'],
    },
    defuse_backing_off: {
      calm: ['Good—keep stepping backward and leave me in peace.', 'Yeah, whatever. Beat it cleanly.'],
      tense: ['Tch… stay in front where I can see you. No sucker punches!'],
    },
    defuse_chill: {
      calm: ['Wasn’t worth my knuckles anyway. Walk off.', 'Fine—dropping it. Go bother somebody else.'],
      tense: ['Alright, peace—keep your distance or we swing again!'],
    },
    defuse_third_party_ally: {
      calm: ['Fine, fine—for you I’ll let this idiot breathe.', 'Alright—got my back, I’ll drop it!'],
      tense: ['Tch… letting ’em go—you owe me a coffee!'],
    },
    defuse_third_party_stranger: {
      calm: ['Tch… fine! Wasn’t worth the headache anyway!', 'Alright, leaving ’em alone—keep ’em outta my face!'],
      tense: ['Fine!! Backing off them—don’t tell me how to live!'],
    },
    breakup_split: {
      calm: ['Tch… fine! Wasn’t worth the headache anyway!', 'Alright, breaking it up!'],
      tense: ['Fine! Tell that idiot to stay back too!'],
    },
    antag_stare: {
      calm: ['Wasn’t staring—you just blocking the damn view!', 'Got eyes in my head, punk—mind your own!'],
      tense: ['Keep yapping about my eyes and lose yours!'],
    },
    antag_face: {
      calm: ['Look in a mirror before talking about faces, punk!', 'You got a real mouth on you!'],
      tense: ['Keep talking and I’ll shut it for you!'],
    },
    antag_tough: {
      calm: ['Only sidewalk blocker here is you!', 'Get lost before I lose my temper!'],
      tense: ['I had enough of your mouth—let’s go!'],
    },
    taunt_guard: {
      calm: ['Oh, you a boxing coach now?!'],
      tense: ['Keep running that trap and lose teeth!'],
    },
    taunt_scared: {
      calm: ['I’ll show you soft in about two seconds!'],
      tense: ['I’m gonna wipe that grin right off!'],
    },
    threat_hands: {
      calm: ['Who the hell you waving fingers at?!', 'Put MY hands up?! Watch your mouth!'],
      tense: ['Okay, okay! Hands up—just get outta my face!'],
    },
    threat_move: {
      calm: ['Move around me—I ain’t budging for loudmouths!', 'Make me clear the sidewalk then!'],
      tense: ['Alright, walking! Quit shouting in my ear!'],
    },
    dismiss_leave: {
      calm: ['Good—gladly getting away from you!', 'Yeah, yeah, I’m walking!'],
      tense: ['Hmph. Better off without this headache.'],
    },
    order_follow: {
      calm: ['Yeah, yeah, dragging my bad knees behind you…'],
      tense: ['Alright, walking! Don’t walk too fast!'],
    },
    order_stay: {
      calm: ['Fine! Glad to stop walking anyway!'],
      tense: ['Standing still! Quit hollering!'],
    },
    order_sit: {
      calm: ['Sitting down—my hip’s gonna complain tomorrow!'],
      tense: ['Down, down—happy now?!'],
    },
    order_stand: {
      calm: ['Ughh, standing up… knees popping like popcorn…'],
      tense: ['I’m up, I’m up!'],
    },
    order_hands_up: {
      calm: ['Hands up—shoulders ache enough already!'],
      tense: ['Palms up! Happy?!'],
    },
    order_hands_down: {
      calm: ['Thank God—arms were cramping up!'],
      tense: ['Lowering ’em—don’t twitch!'],
    },
    order_stop: {
      calm: ['Good! Finally left in peace!'],
      tense: ['About damn time—see ya never!'],
    },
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
      tense: ['Alright, you really pushing my patience!', 'Don’t start something we both regret!'],
    },
    TAUNT: {
      calm: ['Man, why you trying to bait me?!'],
      tense: ['Stop talking trash and relax!', 'Don’t push me, seriously!'],
    },
    THREATEN: {
      calm: ['Whoa—chill! Hands up, I’m stepping back!', 'Easy! Look, I’ll listen—no problems here!'],
      tense: ['Alright, alright! Hands up—I’m obeying, just don’t swing!', 'Okay!! I’m out!'],
    },
    DISMISS_NPC: {
      calm: ['Alright, catch you later then.', 'Sure thing, heading out.'],
      tense: ['Yeah, yeah—I’m walking away right now.'],
    },
    ORDER_FOLLOW: {
      calm: ['Following right behind you.'],
      tense: ['Okay, walking with you!'],
    },
    ORDER_SIT: {
      calm: ['Sitting down right here.'],
      tense: ['Okay, sitting down!'],
    },
    ORDER_HANDS_UP: {
      calm: ['Keeping both hands up.'],
      tense: ['Hands are up!'],
    },
    ORDER_STOP: {
      calm: ['Alright, heading out now.'],
      tense: ['Thank you—clearing out!'],
    },
    TOGGLE_TIE: {
      calm: ['Alright, keeping my wrists still.'],
      tense: ['Easy with that rope!!'],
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
      ],
    },
    BREAK_UP_FIGHT: {
      calm: ['Thank goodness! Yes, stopping right now!', 'I didn’t even want to fight—I’m backing off!'],
      tense: ['Okay!! I’m stopping, I swear!!'],
    },
    ANTAGONIZE: {
      calm: ['H-hey, leave me alone, man!', 'Why are you picking on me?!', 'Please, I didn’t do anything!'],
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
      tense: ['Okay!! Okay, I’m running—leave me alone!', 'Please don’t hit me! I’m getting out of here!'],
    },
    DISMISS_NPC: {
      calm: ['Yes sir! Walking away right now!', 'Thank you—I’m gone!'],
      tense: ['Going! I’m gone, I’m gone!'],
    },
    ORDER_FOLLOW: {
      calm: ['Following right behind you!!'],
      tense: ['Y-yes sir, walking right behind you!!'],
    },
    ORDER_SIT: {
      calm: ['Sitting down right now!!'],
      tense: ['Down low!! Not moving!!'],
    },
    ORDER_HANDS_UP: {
      calm: ['Hands sky high!!'],
      tense: ['Keeping ’em straight up!!'],
    },
    ORDER_STOP: {
      calm: ['Thank you!! Leaving right now!!'],
      tense: ['I’m gone!! Stay safe!!'],
    },
    TOGGLE_TIE: {
      calm: ['Easy, easy—don’t pull it too tight!!'],
      tense: ['Please!! My wrists—I won’t run!!'],
    },
  },
  proud: {
    GREET: {
      calm: ['Respect. Keep stepping smart.', 'Yeah? What’s good on your end.', 'Nodding back. Don’t get comfortable.'],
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
      calm: ['You ain’t scaring nobody around here!', 'Check your tone before I check your jaw!'],
      tense: ['Alright, alright!! Hands up—take it easy, you got it!', 'Put ’em up then! Let’s go!'],
    },
    DISMISS_NPC: {
      calm: ['Don’t act like you’re dismissing me.', 'Yeah, whatever—I got places to be.'],
      tense: ['Fine. Watch your back next time.'],
    },
    ORDER_FOLLOW: {
      calm: ['Walking behind you. Keep moving.'],
      tense: ['Fine, following. Don’t push it.'],
    },
    ORDER_SIT: {
      calm: ['Dropping low. Make it quick.'],
      tense: ['Sitting. Quit barking orders.'],
    },
    ORDER_HANDS_UP: {
      calm: ['Hands up. Happy?'],
      tense: ['Palms up—ease off!'],
    },
    ORDER_STOP: {
      calm: ['About time. Moving along.'],
      tense: ['Catch you around.'],
    },
    TOGGLE_TIE: {
      calm: ['Tch… watch the knots, pal.'],
      tense: ['You’ll regret putting rope on me!!'],
    },
  },
  stoic: {
    GREET: {
      calm: ['Afternoon.', 'Stay observant out here.', 'Nod. Keep moving.', 'Quiet block today. Good.'],
      tense: ['Keep your distance.'],
    },
    SMALL_TALK: {
      calm: ['Street’s been calm. Keep it that way.', 'Stay sharp. That’s all there is to it.'],
      tense: ['Not in the mood for small talk.'],
    },
    DEFUSE: {
      calm: ['Understood. Carry on.', 'Good. No issue.'],
      tense: ['Fair enough. Standing down—stay where I can see you.', 'Fine. Peace—just keep your hands clear.'],
    },
    BREAK_UP_FIGHT: {
      calm: ['Good timing. Calling it off.', 'Understood. Stepping back from this.'],
      tense: ['Fine. Both guards down.'],
    },
    ANTAGONIZE: {
      calm: ['Empty noise doesn’t impress me.', 'Find someone else to bother.'],
      tense: ['Keep pushing and I’ll put you down.', 'Last warning. Step off.'],
    },
    TAUNT: {
      calm: ['Talk is cheap.'],
      tense: ['Less barking. More breathing room.'],
    },
    THREATEN: {
      calm: ['Don’t bluff what you can’t finish.', 'Careful. I don’t flinch easy.'],
      tense: ['Alright—hands up. Not worth dying over.', 'Step closer and find out.'],
    },
    DISMISS_NPC: {
      calm: ['Fine. Moving along.', 'Understood.'],
      tense: ['Smart choice ending this.'],
    },
    ORDER_FOLLOW: {
      calm: ['Following two paces back.'],
      tense: ['Keeping pace behind you.'],
    },
    ORDER_SIT: {
      calm: ['Sitting down cleanly.'],
      tense: ['Down low. Hands clear.'],
    },
    ORDER_HANDS_UP: {
      calm: ['Hands raised clearly.'],
      tense: ['Palms visible.'],
    },
    ORDER_STOP: {
      calm: ['Understood. Moving along.'],
      tense: ['Stepping off cleanly.'],
    },
    TOGGLE_TIE: {
      calm: ['Keeping wrists still.'],
      tense: ['Loose enough to breathe, alright?'],
    },
  },
  grumpy: {
    GREET: {
      calm: ['Yeah, yeah. Keep moving.', 'What do you want? Make it quick.', 'Hmph. At least somebody’s polite.'],
      tense: ['Don’t sweet-talk me now.'],
    },
    SMALL_TALK: {
      calm: ['Too many loudmouths on this sidewalk.', 'Unless you got cash, keep it short.'],
      tense: ['Save your breath!'],
    },
    DEFUSE: {
      calm: ['Yeah, whatever. Beat it.', 'Good. Leave me in peace.'],
      tense: ['Tch… fine. Stay in front of me where I can see you.', 'Keep your distance and we won’t swing again.'],
    },
    BREAK_UP_FIGHT: {
      calm: ['Tch… fine! Wasn’t worth the headache anyway!', 'Alright, breaking it up!'],
      tense: ['Fine! Tell that idiot to stay back too!'],
    },
    ANTAGONIZE: {
      calm: ['You got a real mouth on you, punk!', 'Keep talking and I’ll shut it for you!'],
      tense: ['I had enough of your mouth!', 'Now you’re gonna get it!'],
    },
    TAUNT: {
      calm: ['Oh, you think you funny?!'],
      tense: ['Keep running that trap and lose teeth!', 'I’m gonna wipe that grin off!'],
    },
    THREATEN: {
      calm: ['Who the hell you think you’re talking to?!', 'Wave that finger again and lose it!'],
      tense: ['Okay, okay! Hands up—just get outta my face!', 'Alright, wise guy—let’s dance!'],
    },
    DISMISS_NPC: {
      calm: ['Good—gladly getting away from you.', 'Yeah, yeah, I’m walking!'],
      tense: ['Hmph. Better off without this headache.'],
    },
    ORDER_FOLLOW: {
      calm: ['Yeah, yeah—walking right behind you…'],
      tense: ['Coming, coming—quit barking!'],
    },
    ORDER_SIT: {
      calm: ['Sitting down—my knees hate you…'],
      tense: ['I’m sitting! Happy?!'],
    },
    ORDER_HANDS_UP: {
      calm: ['Hands up—shoulders hurt already!'],
      tense: ['Palms up! Quit yelling!'],
    },
    ORDER_STOP: {
      calm: ['Finally—leaving in peace!'],
      tense: ['See ya never!'],
    },
    TOGGLE_TIE: {
      calm: ['Ow—careful with that rope, man!'],
      tense: ['Hey—don’t pull my shoulders out!!'],
    },
  },
};

const REFUSAL_DEFUSE_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Nah, not right now—you really crossed the line!',
    'Too late for calm talk—keep your guard up!',
    'Don’t try smoothing this over mid-swing!',
  ],
  nervous: [
    'N-no! You already swung at me—stay back!!',
    'I don’t trust you!! Leave me alone!!',
  ],
  proud: [
    'Too late for peace talk now, clown!',
    'You don’t get to start smoke and call timeout!',
    'Keep your hands up—this ain’t over!',
    'Ain’t backing down just ’cause you asked nicely!',
  ],
  stoic: [
    'Too late for talking. Keep your guard up.',
    'Not dropping my guard yet. Prove you mean it.',
    'Words won’t fix this right now.',
  ],
  grumpy: [
    'Screw your peace talk—keep your hands up!',
    'Too late for sorry now, punk!',
    'Don’t tell me to calm down!',
    'You pissed me off—ain’t letting it slide!',
  ],
};

const REFUSAL_BREAKUP_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Stay back a second—this fool started it!',
    'I’ll stop after I tag him once more!',
  ],
  nervous: ['Make HIM stop first!! He’s still coming at me!!'],
  proud: [
    'Stay outta this—this ain’t your business!',
    'Mind your own sidewalk—this fight ain’t over!',
    'Nobody steps between me and a rematch!',
  ],
  stoic: [
    'Stay clear. This is between us.',
    'Not finished yet. Step aside.',
  ],
  grumpy: [
    'Mind your damn business and keep walking!',
    'Quit meddling—I ain’t done with this clown!',
    'Get outta the ring before you catch a stray!',
  ],
};

const REFUSAL_DISMISS_LINES: Record<NpcPersonality, string[]> = {
  friendly: ['Hey, I’m allowed to stand on the sidewalk too.'],
  nervous: ['B-but I live down that way…'],
  proud: [
    'Public sidewalk—I stand wherever I want!',
    'Don’t order me around like I’m your errand boy!',
    'Make me leave then!',
  ],
  stoic: [
    'I’ll move when I’m ready.',
    'You don’t dictate where I stand.',
  ],
  grumpy: [
    'Who died and made you sidewalk boss?!',
    'I’ll walk when my knees say so, punk!',
    'Kiss off—I ain’t moving an inch!',
  ],
};

export const COMBAT_TRASH_TALK: Record<NpcPersonality, string[]> = {
  friendly: [
    'Come on—don’t make me hurt you!',
    'You asked for this scrap!',
    'Stay down before it gets worse!',
    'Should’ve kept it peaceful!',
    'Watch that left hook!',
    'I’m holding my ground here!',
    'Why’d you have to push it?!',
  ],
  nervous: [
    'Stay back!! Just leave me alone!',
    'Stop swinging at me!',
    'Get off me!!',
    'Somebody help!! Get away!!',
    'I’m defending myself!! Stay back!!',
    'Quit cornering me!!',
  ],
  proud: [
    'That all you got, fool?!',
    'Keep your hands up, amateur!',
    'You swinging at ghosts right now!',
    'Eat that leather, punk!',
    'Watch how a real fighter works!',
    'Too slow—clipping you clean!',
    'Chin’s hanging out—fix that!',
    'Thought you were tough—now what?!',
  ],
  stoic: [
    'Sloppy guard.',
    'You’re leaving yourself open.',
    'Watch your spacing.',
    'End this quick.',
    'Predictable.',
    'Keep your elbows tucked.',
    'Wasting stamina.',
  ],
  grumpy: [
    'Hold still so I can drop you!',
    'Gonna wish you stayed home today!',
    'Shut up and take this beating!',
    'You fight like a wet noodle!',
    'My bad knee kicks harder than you!',
    'Quit hopping around like a rabbit!',
    'Gonna teach you some manners!',
  ],
};

export const LOSING_DEFUSE_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Whoa, hold up! You got me—let’s stop!',
    'Alright, chill! No more swinging, I’m done!',
    'Peace, peace! Enough—you made your point!',
    'Hold on—let’s squash this before somebody drops!',
    'Okay, you win! Calling it off!',
  ],
  nervous: [
    'Please stop!! I give up, I’m done!',
    'Whoa—easy! Don’t hit me again, I yield!',
    'I surrender!! Hands up, please stop!!',
    'No more!! You won—let me walk away!!',
    'Please!! Everything hurts, I’m quitting!!',
  ],
  proud: [
    'Tch… alright, pause! Enough—let’s call it!',
    'Hold on—we made our point! Back off!',
    'Alright, alright—you can scrap. Let’s call truce!',
    'Pause!! Before one of us gets hurt bad!',
    'Fair fight—dropping my hands, step back!',
  ],
  stoic: [
    'Enough. You proved your point—standing down.',
    'Hold. No reason to keep going.',
    'Cease fire. This ends now.',
    'We’re done. Lowering my guard.',
    'No point dragging this out—peace.',
  ],
  grumpy: [
    'Alright, alright, enough! Quit swinging!',
    'Whoa—chill out! I had enough of this!',
    'Okay, you hit hard—we’re square, stop!!',
    'Hold up, damn it! Calling uncle!!',
    'Truce, truce!! Leave an old dog alone!!',
  ],
};

const SELF_TALK_LINES: Record<NpcPersonality, string[]> = {
  friendly: [
    'Beautiful day on the block.',
    'Gotta check on the crew later.',
    'Feels good just walking the avenue.',
    'Sun’s hitting right today.',
    'Hope everybody’s eating good tonight.',
    'Nothing beats a smooth afternoon.',
    'Wonder what the homies are up to.',
  ],
  nervous: [
    'Just keep my head down and keep walking…',
    'Man, this neighborhood gets tense fast…',
    'Did somebody just look at me?',
    'Almost home… just act natural…',
    'Why’s everybody walking so fast behind me?',
    'Please let it stay quiet today…',
    'Eyes forward, don’t bump anybody…',
  ],
  proud: [
    'Looking sharp out here today.',
    'Nobody runs this sidewalk better.',
    'Keep my guard sharp, always.',
    'Respect’s earned every step.',
    'Fresh kicks, clean fade—solid day.',
    'Eyes everywhere—stay ten toes down.',
    'They know who owns this strip.',
  ],
  stoic: [
    'Quiet street. Stay observant.',
    'Keep moving. Mind your own business.',
    'Same block, another day.',
    'Patience pays.',
    'Watch the corners, read the crowd.',
    'Stay steady.',
    'Less noise, more focus.',
  ],
  grumpy: [
    'Man, my feet are killing me…',
    'Everybody walking slow today.',
    'Need a coffee before I deal with fools.',
    'Rent went up and the sidewalk’s cracked again…',
    'Too bright, too loud, too many people…',
    'Where’s a bench when you need one?',
    'Better not have somebody bump my shoulder…',
  ],
};

const AMBIENT_FRIENDLY_LINES = [
  'Yo, how’s the block looking?',
  'Stay sharp out here.',
  'Catch you later!',
  'Good weather for a walk.',
  'All quiet on this end.',
  'Looking solid today, neighbor!',
  'Stay hydrated out here in the sun!',
  'Have a smooth afternoon!',
  'Good seeing familiar faces!',
];

const AMBIENT_RIVAL_LINES = [
  'Wrong side of the street, fool.',
  'Keep walking, punk.',
  'Watch yourself around here.',
  'Didn’t invite you onto this strip!',
  'Keep your eyes straight ahead, clown.',
  'Test this corner and see what drops.',
];

const AMBIENT_ANTAGONIZE_LINES = [
  'Watch where you stepping, clown.',
  'You taking up the whole sidewalk!',
  'Quit staring at me like that.',
  'Fix your face before walking past me!',
  'You always walk like you lost?',
  'Move outta the way, slowpoke!',
];

const AMBIENT_DEFUSE_REACT_LINES = [
  'Easy, man—just passing through.',
  'Chill out, nobody wants trouble.',
  'My bad, keeping it moving.',
  'Relax, plenty of sidewalk for both of us.',
  'No beef here—have a good one.',
  'Calm down, ain’t trying to bump nobody.',
];

const AMBIENT_PUSHBACK_LINES = [
  'Say that again to my face!',
  'Who you calling clown?!',
  'Keep walking before I check you!',
  'Watch your damn tone with me!',
  'Step up and say that louder!',
  'Don’t test my patience today!',
];

const WITNESS_DEFUSE_LINES = [
  'Hey! Break it up right now!',
  'Chill out, both of you!',
  'Nobody needs to get hurt here!',
  'Take a breath and walk away!',
  'Stop fighting—there’s kids around here!',
  'Split it up before somebody gets knocked out!',
  'Ain’t worth it—walk different ways!',
];

const WITNESS_HECKLE_LINES = [
  'Yeah! Swing on him already!',
  'Somebody drop this fool!',
  'Ooh, keep your hands up!',
  'Weak guard—catch him!',
  'Ooh!! Left hook right there!',
  'Don’t back down now—throw hands!',
  'Clean shot! Keep going!',
];

const WITNESS_PANIC_LINES = [
  'Whoa!! They’re throwing hands!',
  'Somebody stop ’em!',
  'Oh man, this is getting ugly!',
  'Get out the way—they’re brawling!',
  'Somebody call for help!!',
  'Lord, please stop ’em before somebody drops!',
];

export function pickDialogueLine(lines: readonly string[]): string {
  return lines[Math.floor(Math.random() * lines.length)] ?? '';
}

function pickEntry<T>(entries: readonly T[]): T {
  return entries[Math.floor(Math.random() * entries.length)];
}

function getCueReply(
  personality: NpcPersonality,
  action: DialogueAction,
  cue: DialogueCue,
  tense: boolean
): string {
  const cuePool = NPC_CUE_REPLIES[personality][cue];
  if (cuePool) {
    const sub = tense ? cuePool.tense : cuePool.calm;
    if (sub && sub.length > 0) return pickDialogueLine(sub);
    const alt = tense ? cuePool.calm : cuePool.tense;
    if (alt && alt.length > 0) return pickDialogueLine(alt);
  }
  const fallback = NPC_REPLIES[personality][action];
  return pickDialogueLine(tense ? fallback.tense : fallback.calm);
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

function isTargetFightingAnotherNpc(player: PedActor, target: PedActor): boolean {
  return (
    !target.movement.ragdollState.active &&
    Boolean(target.aiTargetActorId) &&
    target.aiTargetActorId !== player.id &&
    (target.aiMood === 'COMBAT' ||
      target.aiMood === 'CONFRONTING' ||
      target.aiStatusLabel === 'TRYING TO DEFUSE')
  );
}

export function findDialogueTarget(
  player: PedActor,
  npcActors: readonly PedActor[],
  camDir: THREE.Vector3
): { npc: PedActor; dist: number } | null {
  if (player.movement.wasted || player.movement.ragdollState.active) return null;

  const pPos = player.movement.pos;
  const maxDist = 5.6;

  const fwdX = Math.sin(player.movement.currentRotation);
  const fwdZ = Math.cos(player.movement.currentRotation);
  const camLen = Math.hypot(camDir.x, camDir.z);
  const cX = camLen > 1e-4 ? camDir.x / camLen : fwdX;
  const cZ = camLen > 1e-4 ? camDir.z / camLen : fwdZ;

  const hasValidRay = player.intent.aimOrigin.lengthSq() > 0 && camDir.lengthSq() > 0.25;
  const rayOrigX = hasValidRay ? player.intent.aimOrigin.x : pPos.x;
  const rayOrigY = hasValidRay ? player.intent.aimOrigin.y : pPos.y + 1.55;
  const rayOrigZ = hasValidRay ? player.intent.aimOrigin.z : pPos.z;
  const rayLen = camDir.length();
  const rDx = rayLen > 1e-4 ? camDir.x / rayLen : cX;
  const rDy = rayLen > 1e-4 ? camDir.y / rayLen : 0;
  const rDz = rayLen > 1e-4 ? camDir.z / rayLen : cZ;

  let bestNpc: PedActor | null = null;
  let bestDist = maxDist;
  let bestScore = -Infinity;

  for (let i = 0; i < npcActors.length; i++) {
    const npc = npcActors[i];
    if (npc.movement.wasted) continue;
    const dx = npc.movement.pos.x - pPos.x;
    const dy = Math.abs(npc.movement.pos.y - pPos.y);
    const dz = npc.movement.pos.z - pPos.z;
    if (dy > 2.5) continue;
    const d = Math.hypot(dx, dz);
    if (d > maxDist || d < 0.05) continue;

    const nx = dx / d;
    const nz = dz / d;
    const camDot = nx * cX + nz * cZ;
    const bodyDot = nx * fwdX + nz * fwdZ;

    // 3D look-ray precision against NPC upper torso/head so aiming at a specific NPC in a crowd selects them accurately
    const targetMidY =
      npc.movement.pos.y +
      (npc.movement.ragdollState.active ? 0.35 : npc.movement.crouching ? 0.85 : 1.32);
    const rx = npc.movement.pos.x - rayOrigX;
    const ry = targetMidY - rayOrigY;
    const rz = npc.movement.pos.z - rayOrigZ;
    const rayDist = Math.hypot(rx, ry, rz);
    const rayDot =
      rayDist > 1e-4 ? (rx * rDx + ry * rDy + rz * rDz) / rayDist : camDot;
    const rayProj = rayDist * rayDot;
    const perpMiss = rayProj >= 0 ? Math.sqrt(Math.max(0, rayDist * rayDist - rayProj * rayProj)) : rayDist;

    const lookingAtNpc = (rayDot >= 0.88 && perpMiss <= 1.15) || (camDot >= 0.72 && d < 2.2);
    const touchingFront = d < 0.92 && (camDot >= 0.38 || bodyDot >= 0.55);
    if (!lookingAtNpc && !touchingFront) continue;

    const score =
      rayDot * 18.0 -
      perpMiss * 4.5 +
      camDot * 2.2 +
      (maxDist - d) * 0.35;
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
  const targetFightingOther = isTargetFightingAnotherNpc(player, target);
  const postFightExhausted =
    !isFriendlyHomie &&
    !targetFightingOther &&
    target.postFightDefusesUsed >= 3 &&
    (target.aiMood === 'COMBAT' ||
      target.aiMood === 'CONFRONTING' ||
      worldTime - target.lastHitByPlayerTime < 12.0);
  const betrayed =
    !isFriendlyHomie &&
    !targetFightingOther &&
    (worldTime < target.betrayedTruceUntil || postFightExhausted);
  const fightParticipants = getActiveNpcFightParticipants(player, target, npcActors);
  const targetInNpcFight =
    fightParticipants.includes(target) ||
    (fightParticipants.length >= 2 && target.movement.pos.distanceTo(player.movement.pos) <= 5.2);

  const isObeying =
    target.obeyingPlayer ||
    target.obeyMoveMode !== 'NONE' ||
    target.obeyHandsUp ||
    target.aiStatusLabel.startsWith('OBEYING') ||
    target.aiStatusLabel.startsWith('FOLLOWING') ||
    target.aiStatusLabel.startsWith('SITTING') ||
    target.aiStatusLabel.startsWith('HANDS UP');
  const isScaredOrYielding =
    target.aiMood === 'SCARED' ||
    target.aiMood === 'CORNERED' ||
    target.aiStatusLabel === 'TRYING TO DEFUSE' ||
    target.aiStatusLabel === 'YIELDING';
  const isTense = target.aiMood !== 'CALM' || target.dialogueIrritation >= 25;
  const onCooldown = player.dialogueCooldown > 0.05;

  let options: DialoguePromptOption[];
  let moodLabel: string;

  if (isRagdolled) {
    moodLabel = target.ragdoll.mode === 'GET_UP' ? 'Getting Up' : 'Downed';
    options = isFriendlyHomie
      ? [
          {
            slot: 1,
            action: 'DEFUSE',
            label: 'Ease Up',
            keyHint: '1',
            disabled: onCooldown,
          },
          { slot: 2, action: 'SMALL_TALK', label: 'You Good?', keyHint: '2', disabled: onCooldown },
        ]
      : [
          {
            slot: 1,
            action: 'DEFUSE',
            label: betrayed ? 'No Trust' : 'Ease Up',
            keyHint: '1',
            disabled: onCooldown || betrayed,
          },
          { slot: 2, action: 'SMALL_TALK', label: 'You Good?', keyHint: '2', disabled: onCooldown },
          target.handsTied || target.obeyingPlayer
            ? {
                slot: 3,
                action: 'TOGGLE_TIE',
                label: target.handsTied ? 'Untie Rope' : 'Tie Hands',
                keyHint: '3',
                disabled: onCooldown,
              }
            : {
                slot: 3,
                action: 'ANTAGONIZE',
                label: 'Antagonize',
                keyHint: '3',
                disabled: onCooldown,
              },
          { slot: 4, action: 'THREATEN', label: 'Stay Down', keyHint: '4', disabled: onCooldown },
        ];
  } else if (targetInNpcFight && fightParticipants.length >= 2) {
    moodLabel = fightParticipants.some((f) => f.aiMood === 'COMBAT') ? 'Brawl' : 'Fighting';
    options = isFriendlyHomie
      ? [
          {
            slot: 1,
            action: 'BREAK_UP_FIGHT',
            label: 'Break Up Fight',
            keyHint: '1',
            disabled: onCooldown,
          },
          { slot: 2, action: 'SMALL_TALK', label: 'You Good?', keyHint: '2', disabled: onCooldown },
        ]
      : [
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
  } else if (targetFightingOther) {
    moodLabel = target.aiMood === 'COMBAT' ? 'Fighting Other' : 'Beefing';
    options = isFriendlyHomie
      ? [
          {
            slot: 1,
            action: 'DEFUSE',
            label: 'Call Off',
            keyHint: '1',
            disabled: onCooldown,
          },
          { slot: 2, action: 'SMALL_TALK', label: 'You Good?', keyHint: '2', disabled: onCooldown },
        ]
      : [
          {
            slot: 1,
            action: 'DEFUSE',
            label: 'Step In / Calm',
            keyHint: '1',
            disabled: onCooldown,
          },
          { slot: 2, action: 'TAUNT', label: 'Taunt', keyHint: '2', disabled: onCooldown },
          { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
          { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
        ];
  } else if (isObeying) {
    const isFollowing = target.obeyMoveMode === 'FOLLOW' || target.obeyOrder === 'FOLLOW';
    const isSitting = target.obeyMoveMode === 'SIT' || target.obeyOrder === 'SIT';
    const hasHandsUp = target.obeyHandsUp || target.obeyOrder === 'HANDS_UP';
    const nearestBench = !isSitting
      ? target.movement.findNearestFreeBenchForPoint(
          target.movement.pos.x,
          target.movement.pos.y,
          target.movement.pos.z,
          9.5
        )
      : null;
    const baseMoodLabel = target.handsTied
      ? isFollowing
        ? 'Following · Tied'
        : isSitting
        ? 'Sitting · Tied'
        : 'Tied Up'
      : isFollowing && hasHandsUp
      ? 'Following · Hands Up'
      : isSitting && hasHandsUp
      ? 'Sitting · Hands Up'
      : isFollowing
      ? 'Following'
      : isSitting
      ? 'Sitting'
      : hasHandsUp
      ? 'Hands Up'
      : 'Obeying';
    moodLabel = target.obeyUnderThreat
      ? baseMoodLabel === 'Obeying'
        ? 'Captive'
        : `Captive · ${baseMoodLabel}`
      : baseMoodLabel;
    options = [
      {
        slot: 1,
        action: 'ORDER_FOLLOW',
        label: isFollowing ? 'Stay Put' : 'Follow Me',
        keyHint: '1',
        disabled: onCooldown,
      },
      {
        slot: 2,
        action: 'ORDER_SIT',
        label: isSitting ? 'Stand Up' : nearestBench ? 'Sit on Bench' : 'Sit Down',
        keyHint: '2',
        disabled: onCooldown,
      },
      {
        slot: 3,
        action: target.handsTied ? 'TOGGLE_TIE' : 'ORDER_HANDS_UP',
        label: target.handsTied ? 'Untie Rope' : hasHandsUp ? 'Hands Down' : 'Hands Up',
        keyHint: '3',
        disabled: onCooldown,
      },
      {
        slot: 4,
        action: 'ORDER_STOP',
        label: 'Stop Obeying',
        keyHint: '4',
        disabled: onCooldown,
      },
    ];
  } else if (isScaredOrYielding) {
    moodLabel =
      target.aiStatusLabel === 'TRYING TO DEFUSE' ? 'Yielding' : MOOD_LABELS[target.aiMood];
    options = isFriendlyHomie
      ? [
          { slot: 1, action: 'DEFUSE', label: 'Call Off', keyHint: '1', disabled: onCooldown },
          { slot: 2, action: 'SMALL_TALK', label: 'Hype Up', keyHint: '2', disabled: onCooldown },
        ]
      : [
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
    options = isFriendlyHomie
      ? [
          { slot: 1, action: 'DEFUSE', label: 'Call Off', keyHint: '1', disabled: onCooldown },
          { slot: 2, action: 'SMALL_TALK', label: 'Hype Up', keyHint: '2', disabled: onCooldown },
        ]
      : [
          {
            slot: 1,
            action: 'DEFUSE',
            label: betrayed ? 'No Trust' : 'Defuse',
            keyHint: '1',
            disabled: onCooldown || betrayed,
          },
          { slot: 2, action: 'TAUNT', label: 'Taunt', keyHint: '2', disabled: onCooldown },
          { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
          { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
        ];
  } else {
    moodLabel = MOOD_LABELS[target.aiMood];
    options = isFriendlyHomie
      ? [
          { slot: 1, action: 'GREET', label: 'Greet', keyHint: '1', disabled: onCooldown },
          { slot: 2, action: 'SMALL_TALK', label: 'Hype Up', keyHint: '2', disabled: onCooldown },
        ]
      : [
          { slot: 1, action: 'GREET', label: 'Greet', keyHint: '1', disabled: onCooldown },
          {
            slot: 2,
            action: 'SMALL_TALK',
            label: 'Small Talk',
            keyHint: '2',
            disabled: onCooldown,
          },
          { slot: 3, action: 'ANTAGONIZE', label: 'Antagonize', keyHint: '3', disabled: onCooldown },
          { slot: 4, action: 'THREATEN', label: 'Threaten', keyHint: '4', disabled: onCooldown },
        ];
  }

  const resolveMoodTone = (rawMood: string): DialogueMoodTone => {
    if (
      rawMood === 'Hostile' ||
      rawMood === 'Fighting' ||
      rawMood === 'Brawl' ||
      rawMood === 'Betrayed' ||
      rawMood === 'Fighting Other'
    ) {
      return 'danger';
    }
    if (
      rawMood.startsWith('Captive') ||
      rawMood === 'Confronting' ||
      rawMood === 'Beefing' ||
      rawMood === 'Downed' ||
      rawMood === 'Getting Up'
    ) {
      return 'warn';
    }
    if (rawMood.startsWith('Following')) {
      return 'follow';
    }
    if (
      rawMood === 'Scared' ||
      rawMood === 'Cornered' ||
      rawMood === 'Yielding' ||
      rawMood === 'Obeying' ||
      rawMood.startsWith('Sitting') ||
      rawMood.startsWith('Hands Up') ||
      rawMood === 'Tied Up'
    ) {
      return 'info';
    }
    if (rawMood === 'Wary' || rawMood === 'Watching') return 'wary';
    return 'muted';
  };

  const lang = getGameLanguage();
  const rawTargetName =
    targetInNpcFight && fightParticipants.length >= 2 && !isRagdolled
      ? `${target.title} (+${fightParticipants.length - 1})`
      : target.title;

  return {
    targetId: target.id,
    targetName: translateActorTitle(rawTargetName, lang),
    personalityLabel: translatePersonality(target.personality, lang),
    moodLabel: translateMoodLabel(moodLabel, lang),
    moodTone: resolveMoodTone(moodLabel),
    distance: dist,
    options: options.map((opt) => ({
      ...opt,
      label: translatePromptOptionLabel(opt.label, lang),
    })),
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

function computeDefuseSuccessChance(
  player: PedActor,
  target: PedActor,
  isFriendlyGroup: boolean,
  isThirdPartyFight: boolean
): number {
  if (
    isFriendlyGroup ||
    target.aiMood === 'SCARED' ||
    target.aiMood === 'CORNERED' ||
    target.aiStatusLabel === 'TRYING TO DEFUSE' ||
    target.aiStatusLabel === 'OBEYING'
  ) {
    return 1.0;
  }
  const p = target.personality;
  let chance =
    p === 'nervous'
      ? 0.98
      : p === 'friendly'
      ? 0.96
      : p === 'stoic'
      ? 0.92
      : p === 'grumpy'
      ? 0.86
      : 0.82;

  if (target.aiMood === 'COMBAT') chance -= 0.06;
  if (isRivalGang(player, target)) chance -= 0.35;
  else if (target.groupId === 'rts_crew') chance -= 0.07;
  if (target.dialogueIrritation >= 75) chance -= 0.06;
  if (isThirdPartyFight && target.dialogueRapport >= 0 && !isRivalGang(player, target)) chance += 0.08;
  const hpRatio = target.movement.health / Math.max(1, target.movement.maxHealth);
  if (hpRatio < 0.55) chance += 0.12;
  if (player.settings.muscle >= 64) chance += 0.08;
  if (target.dialogueDefuseCount >= 1) {
    chance += Math.min(0.22, target.dialogueDefuseCount * 0.11);
  }

  return THREE.MathUtils.clamp(chance, isRivalGang(player, target) ? 0.25 : 0.65, 0.99);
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
      !isRivalGang(other, player) &&
      other.bubbleTimer <= 0
    ) {
      extras++;
      other.socialFocusTimer = 3.2;
      other.socialFocusTargetId = player.id;
      other.socialFocusPassiveOnly = false;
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
    } else if (action === 'ANTAGONIZE' && other.aiMood === 'CALM') {
      const targetCrew =
        Boolean(other.groupId && other.groupId === primaryTarget.groupId) &&
        other.groupId !== player.groupId;
      if (targetCrew) {
        extras++;
        other.socialFocusTimer = 3.4;
        other.socialFocusTargetId = player.id;
        other.socialFocusPassiveOnly = false;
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

  const pPos = player.movement.pos;
  const tPos = target.movement.pos;
  const dist = Math.hypot(tPos.x - pPos.x, tPos.z - pPos.z);
  const isFriendlyGroup = Boolean(target.groupId && target.groupId === player.groupId);
  const isRagdolled = target.movement.ragdollState.active;
  const isTense = target.aiMood !== 'CALM' || target.dialogueIrritation >= 25;
  const targetFightingOther = isTargetFightingAnotherNpc(player, target);
  const fightParticipants = getActiveNpcFightParticipants(player, target, allNpcs);
  const isFightContext =
    !isRagdolled &&
    fightParticipants.length >= 2 &&
    (fightParticipants.includes(target) || dist <= 5.2);

  if (
    isFriendlyGroup &&
    (action === 'ANTAGONIZE' ||
      action === 'TAUNT' ||
      (action === 'THREATEN' && !isFightContext))
  ) {
    return;
  }

  // Enforce strict 2-second dialogue cooldown so player cannot spam interactions
  player.dialogueCooldown = 2.0;

  turnActorToward(player, tPos.x, tPos.z, 0.85);
  if (!isRagdolled && target.aiMood !== 'SCARED' && target.aiMood !== 'CORNERED') {
    target.socialFocusTimer = 3.8;
    target.socialFocusTargetId = player.id;
    target.socialFocusPassiveOnly = false;
  }

  let spokenEntry: PlayerDialogueEntry;
  if (isRagdolled && PLAYER_RAGDOLL_LINES[action]?.length) {
    spokenEntry = pickEntry(PLAYER_RAGDOLL_LINES[action]!);
  } else if (action === 'ORDER_FOLLOW' && (target.obeyMoveMode === 'FOLLOW' || target.obeyOrder === 'FOLLOW')) {
    spokenEntry = pickEntry(PLAYER_ORDER_TOGGLE_LINES.stay);
  } else if (action === 'ORDER_SIT' && (target.obeyMoveMode === 'SIT' || target.obeyOrder === 'SIT')) {
    spokenEntry = pickEntry(PLAYER_ORDER_TOGGLE_LINES.stand);
  } else if (action === 'ORDER_HANDS_UP' && (target.obeyHandsUp || target.obeyOrder === 'HANDS_UP')) {
    spokenEntry = pickEntry(PLAYER_ORDER_TOGGLE_LINES.handsDown);
  } else if (action === 'DEFUSE' && targetFightingOther && !isFriendlyGroup) {
    const useAllyIntervention = target.groupId !== 'rts_crew' && target.dialogueRapport >= -10;
    spokenEntry = pickEntry(
      useAllyIntervention ? PLAYER_THIRD_PARTY_DEFUSE_ALLY : PLAYER_THIRD_PARTY_DEFUSE_STRANGER
    );
  } else {
    const lineBank = PLAYER_LINES[action];
    spokenEntry = pickEntry(isFriendlyGroup ? lineBank.friendly : lineBank.default);
  }

  const playerLine = spokenEntry.text;
  const cue = spokenEntry.cue;

  const playerTone: ChatBubbleTone =
    action === 'GREET' || action === 'SMALL_TALK'
      ? 'friendly'
      : action === 'DEFUSE' ||
        action === 'DISMISS_NPC' ||
        action === 'BREAK_UP_FIGHT' ||
        action === 'ORDER_STOP'
      ? 'calm'
      : action === 'ORDER_FOLLOW' || action === 'ORDER_SIT' || action === 'ORDER_HANDS_UP'
      ? 'scared'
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
  } else if (action === 'DEFUSE' || action === 'BREAK_UP_FIGHT' || action === 'ORDER_STOP') {
    playerGesture = 'CALM_PALMS';
  } else if (action === 'DISMISS_NPC') {
    playerGesture = 'DISMISS';
  } else if (action === 'ORDER_FOLLOW' || action === 'ORDER_SIT' || action === 'ORDER_HANDS_UP') {
    playerGesture = action === 'ORDER_FOLLOW' ? 'POINT' : 'THREATEN_FINGER';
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

  if (action === 'TOGGLE_TIE' && !isFriendlyGroup) {
    const nextTied = !target.handsTied;
    if (nextTied && !target.obeyingPlayer) {
      return;
    }
    target.setHandsTied(nextTied);
    target.unwatchedCaptiveTimer = 0;
    target.captiveWaitTalkCooldown = 6.5 + Math.random() * 3.5;
    if (nextTied) {
      target.obeyingPlayer = true;
      target.obeyUnderThreat = true;
      target.obeyHandsUp = false;
      if (target.obeyMoveMode === 'NONE') {
        target.obeyMoveMode = 'STAND';
      }
      target.obeyOrder =
        target.obeyMoveMode === 'SIT'
          ? 'SIT'
          : target.obeyMoveMode === 'FOLLOW'
          ? 'FOLLOW'
          : 'STAND';
      target.obeyTimer = Math.max(target.obeyTimer, 999);
      target.dialogueFear = Math.max(target.dialogueFear, 68);
      target.aiTargetActorId = null;
      target.combat.setAttackModeHeld(false);
      target.combat.cancel();
      target.movement.releaseSprint();
      target.queueReply(
        0.24,
        p === 'nervous' ? 'Easy with that rope!!' : "Hey—don't tie my hands!!",
        'scared',
        'NONE',
        2.3
      );
      onApplyBrainOutcome(
        target,
        {
          nextMood: 'WARY',
          duration: 999,
          statusLabel: 'TIED UP',
          standDownTargetId: target.id,
        },
        player
      );
    } else {
      target.queueReply(0.24, 'Alright... thanks for cutting me loose.', 'calm', 'NOD', 2.2);
      onApplyBrainOutcome(
        target,
        {
          nextMood: 'WARY',
          duration: target.obeyingPlayer ? 999 : 6.0,
          statusLabel: target.obeyingPlayer ? 'OBEYING' : 'FREE TO GO',
          standDownTargetId: target.id,
        },
        player
      );
    }
    return;
  }

  if (
    action === 'ORDER_FOLLOW' ||
    action === 'ORDER_SIT' ||
    action === 'ORDER_HANDS_UP' ||
    action === 'ORDER_STOP'
  ) {
    if (action === 'ORDER_STOP') {
      clearReputationLinksForTarget(reputation, target.id);
      target.obeyingPlayer = false;
      target.obeyOrder = 'NONE';
      target.obeyMoveMode = 'NONE';
      target.obeyHandsUp = false;
      target.obeyUnderThreat = false;
      target.unwatchedCaptiveTimer = 0;
      target.obeyTimer = 0;
      target.sittingBenchId = null;
      target.sittingSeatIdx = -1;
      target.movement.releaseBenchSeat(true);
      target.movement.setCrouchWanted(false);
      target.dialogueFear = Math.max(0, target.dialogueFear - 30);
      target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 22);
      target.combat.setAttackModeHeld(false);
      const replyText = target.handsTied
        ? "Wait—you're just leaving my hands tied?!"
        : getCueReply(p, 'ORDER_STOP', 'order_stop', isTense);
      target.queueReply(
        0.32,
        replyText,
        target.handsTied || p === 'nervous' ? 'scared' : 'calm',
        target.handsTied ? 'NONE' : p === 'nervous' ? 'HANDS_UP' : 'NOD',
        2.6
      );
      onApplyBrainOutcome(
        target,
        {
          nextMood: 'CALM',
          duration: 7.5,
          statusLabel: target.handsTied ? 'TIED UP' : 'FREE TO GO',
          standDownTargetId: target.id,
        },
        player
      );
      return;
    }

    target.obeyingPlayer = true;
    target.obeyTimer = 999;
    target.captiveWaitTalkCooldown = 7.0 + Math.random() * 4.0;
    target.combat.setAttackModeHeld(false);

    if (action === 'ORDER_FOLLOW') {
      const nextFollow = target.obeyMoveMode !== 'FOLLOW';
      target.obeyMoveMode = nextFollow ? 'FOLLOW' : 'STAND';
      if (nextFollow) {
        target.sittingBenchId = null;
        target.sittingSeatIdx = -1;
        target.movement.releaseBenchSeat(true);
      }
      target.movement.setCrouchWanted(false);
      const replyText = getCueReply(
        p,
        'ORDER_FOLLOW',
        nextFollow ? 'order_follow' : 'order_stay',
        isTense
      );
      target.queueReply(
        0.32,
        replyText,
        'scared',
        target.obeyHandsUp ? 'NONE' : nextFollow ? 'NOD' : 'CALM_PALMS',
        2.5
      );
    } else if (action === 'ORDER_SIT') {
      const nextSit = target.obeyMoveMode !== 'SIT';
      target.obeyMoveMode = nextSit ? 'SIT' : 'STAND';
      if (nextSit) {
        const benchMatch = target.movement.findNearestFreeBenchForPoint(
          target.movement.pos.x,
          target.movement.pos.y,
          target.movement.pos.z,
          9.5
        );
        if (benchMatch) {
          target.movement.releaseBenchSeat(true);
          benchMatch.seat.occupantId = target.id;
          target.sittingBenchId = benchMatch.bench.id;
          target.sittingSeatIdx = benchMatch.seatIdx;
          target.movement.setCrouchWanted(false);
        } else {
          target.sittingBenchId = null;
          target.sittingSeatIdx = -1;
          target.movement.releaseBenchSeat(true);
          target.movement.setCrouchWanted(true);
        }
      } else {
        target.sittingBenchId = null;
        target.sittingSeatIdx = -1;
        target.movement.releaseBenchSeat(true);
        target.movement.setCrouchWanted(false);
      }
      const replyText = getCueReply(
        p,
        'ORDER_SIT',
        nextSit ? 'order_sit' : 'order_stand',
        isTense
      );
      target.queueReply(
        0.32,
        replyText,
        'scared',
        target.obeyHandsUp ? 'NONE' : nextSit ? 'SIT_DOWN' : 'NOD',
        2.5
      );
    } else {
      if (target.handsTied) {
        target.queueReply(
          0.25,
          "My hands are tied with rope—I can't raise them!",
          'scared',
          'NONE',
          2.2
        );
      } else {
        const nextHandsUp = !target.obeyHandsUp;
        target.obeyHandsUp = nextHandsUp;
        if (target.obeyMoveMode === 'NONE') {
          target.obeyMoveMode = 'STAND';
        }
        const replyText = getCueReply(
          p,
          'ORDER_HANDS_UP',
          nextHandsUp ? 'order_hands_up' : 'order_hands_down',
          isTense
        );
        target.queueReply(
          0.32,
          replyText,
          'scared',
          nextHandsUp ? 'NONE' : 'CALM_PALMS',
          2.5
        );
      }
    }

    target.obeyOrder =
      target.obeyMoveMode === 'FOLLOW'
        ? 'FOLLOW'
        : target.obeyMoveMode === 'SIT'
        ? 'SIT'
        : target.obeyHandsUp
        ? 'HANDS_UP'
        : 'STAND';

    onApplyBrainOutcome(
      target,
      {
        nextMood: 'WARY',
        duration: 999,
        statusLabel: 'OBEYING',
        standDownTargetId: target.id,
      },
      player
    );
    return;
  }

  if (isRagdolled) {
    if (action === 'DEFUSE') {
      const ragPostFightExhausted =
        !isFriendlyGroup &&
        target.postFightDefusesUsed >= 3 &&
        (target.aiMood === 'COMBAT' || worldTime - target.lastHitByPlayerTime < 12.0);
      if (!isFriendlyGroup && (worldTime < target.betrayedTruceUntil || ragPostFightExhausted)) {
        target.queueReply(0.36, 'Get lost… cheap shot bastard…', 'hostile', 'NONE', 2.6);
        onApplyBrainOutcome(
          target,
          { nextMood: 'COMBAT', duration: 16.0, statusLabel: 'BETRAYED' },
          player
        );
        return;
      }
      const playerFoughtRag =
        !isFriendlyGroup &&
        (target.aiMood === 'COMBAT' ||
          target.aiMood === 'CONFRONTING' ||
          (worldTime > 0 && worldTime - target.lastHitByPlayerTime < 14.0) ||
          target.timesKnockedOut > 0);
      if (playerFoughtRag) {
        const ragChance = computeDefuseSuccessChance(player, target, isFriendlyGroup, false);
        if (Math.random() >= ragChance) {
          target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + 12, 0, 100);
          target.queueReply(
            0.34,
            pickDialogueLine(REFUSAL_DEFUSE_LINES[p]),
            'hostile',
            'NONE',
            2.6
          );
          onApplyBrainOutcome(
            target,
            { nextMood: 'COMBAT', duration: 14.0, statusLabel: 'HOSTILE' },
            player
          );
          return;
        }
      }
      target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 45);
      target.dialogueFear = Math.max(0, target.dialogueFear - 30);
      target.obeyingPlayer = false;
      target.obeyOrder = 'NONE';
      target.obeyTimer = 0;
      target.combat.setAttackModeHeld(false);
      if (!isFriendlyGroup && playerFoughtRag) {
        target.postFightDefusesUsed++;
        target.defusedAfterFightUntil = worldTime + 12.0;
        target.truceWatchTimer = 12.0;
        outcome = {
          nextMood: 'WARY',
          duration: 12.0,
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
      const ragPool = NPC_RAGDOLL_CUE_REPLIES[p].rag_ease[isTense ? 'tense' : 'calm'];
      target.queueReply(0.36, pickDialogueLine(ragPool), 'calm', 'NONE', 2.75);
      onApplyBrainOutcome(target, outcome, player);
      return;
    }

    if (action === 'SMALL_TALK') {
      target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport + 10, -100, 100);
      target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 16);
      const ragPool = NPC_RAGDOLL_CUE_REPLIES[p].rag_okay[isTense ? 'tense' : 'calm'];
      target.queueReply(0.36, pickDialogueLine(ragPool), 'neutral', 'NONE', 2.75);
      return;
    }

    if (action === 'TAUNT') {
      target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + 30, 0, 100);
      const ragPool = NPC_RAGDOLL_CUE_REPLIES[p].rag_mock[isTense ? 'tense' : 'calm'];
      target.queueReply(
        0.34,
        pickDialogueLine(ragPool),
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
      const ragPool = NPC_RAGDOLL_CUE_REPLIES[p].rag_staydown[isTense ? 'tense' : 'calm'];
      target.queueReply(0.34, pickDialogueLine(ragPool), 'scared', 'NONE', 2.75);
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
    let anyBrokenUp = false;
    for (let i = 0; i < participants.length; i++) {
      const f = participants[i];
      const fp = f.personality;
      const fFriendly = Boolean(f.groupId && f.groupId === player.groupId);
      const chance = computeDefuseSuccessChance(player, f, fFriendly, true);
      const listens = Math.random() < chance;

      f.socialFocusTimer = 3.2;
      f.socialFocusTargetId = player.id;
      f.socialFocusPassiveOnly = false;

      if (listens) {
        anyBrokenUp = true;
        clearReputationLinksForTarget(reputation, f.id);
        f.dialogueIrritation = Math.max(0, f.dialogueIrritation - 50);
        f.losingDefuseAttempted = false;
        f.combat.setAttackModeHeld(false);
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
        const replyText = getCueReply(fp, 'BREAK_UP_FIGHT', 'breakup_split', i > 0);
        f.queueReply(
          0.34 + i * 0.48,
          replyText,
          'calm',
          fp === 'nervous' ? 'HANDS_UP' : 'CALM_PALMS',
          2.65
        );
      } else {
        // Refuses to listen — keeps fighting their opponent or snaps at you
        f.dialogueIrritation = THREE.MathUtils.clamp(f.dialogueIrritation + 12, 0, 100);
        f.queueReply(
          0.34 + i * 0.48,
          pickDialogueLine(REFUSAL_BREAKUP_LINES[fp]),
          'hostile',
          fp === 'proud' ? 'CHEST_THUMP' : 'THREATEN_FINGER',
          2.55
        );
      }
    }

    if (anyBrokenUp) {
      for (let i = 0; i < allNpcs.length; i++) {
        const bystander = allNpcs[i];
        if (bystander.movement.wasted || bystander.movement.ragdollState.active) continue;
        if (isRivalGang(bystander, player)) continue;
        const wasScaredVictim =
          (bystander.aiMood === 'SCARED' || bystander.aiMood === 'CORNERED') &&
          participants.some((pt) => pt.id === bystander.aiTargetActorId);
        if (!wasScaredVictim) continue;
        if (worldTime - bystander.lastThankedPlayerTime < 8.0) continue;
        bystander.lastThankedPlayerTime = worldTime;
        bystander.dialogueRapport = THREE.MathUtils.clamp(bystander.dialogueRapport + 22, -100, 100);
        bystander.dialogueFear = Math.max(0, bystander.dialogueFear - 38);
        bystander.socialFocusTimer = 3.2;
        bystander.socialFocusTargetId = player.id;
        bystander.socialFocusPassiveOnly = false;
        onApplyBrainOutcome(
          bystander,
          { nextMood: 'CALM', duration: 7.0, statusLabel: 'GRATEFUL', standDownTargetId: '*' },
          player
        );
        bystander.queueReply(0.65, 'Thank you for breaking that up!', 'friendly', 'WAVE', 2.6);
      }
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

    const replyText = getCueReply(p, action, cue, isTense);
    target.queueReply(0.36, replyText, replyTone, replyGesture, 2.75);
    triggerNearbyGroupReactions(action, player, target, allNpcs, onApplyBrainOutcome);
    return;
  }

  if (action === 'DEFUSE') {
    const postFightExhausted =
      !isFriendlyGroup &&
      !targetFightingOther &&
      target.postFightDefusesUsed >= 3 &&
      (target.aiMood === 'COMBAT' ||
        target.aiMood === 'CONFRONTING' ||
        worldTime - target.lastHitByPlayerTime < 12.0);
    if (
      !isFriendlyGroup &&
      !targetFightingOther &&
      (worldTime < target.betrayedTruceUntil || postFightExhausted)
    ) {
      target.queueReply(
        0.34,
        'Fool me once! Not falling for that cheap truce again!',
        'hostile',
        'THREATEN_FINGER',
        2.7
      );
      onApplyBrainOutcome(
        target,
        { nextMood: 'COMBAT', duration: 18.0, statusLabel: 'BETRAYED' },
        player
      );
      return;
    }

    target.dialogueDefuseCount++;

    // Compliance check: forgiving enough that genuine peace attempts usually work
    const successChance = computeDefuseSuccessChance(
      player,
      target,
      isFriendlyGroup,
      targetFightingOther
    );
    const obeys = Math.random() < successChance;

    if (!obeys) {
      target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + 6, 0, 100);
      const refusalPool = targetFightingOther ? REFUSAL_BREAKUP_LINES[p] : REFUSAL_DEFUSE_LINES[p];
      target.queueReply(
        0.34,
        pickDialogueLine(refusalPool),
        'hostile',
        p === 'proud' ? 'CHEST_THUMP' : 'THREATEN_FINGER',
        2.75
      );
      if (!targetFightingOther && target.aiMood !== 'COMBAT') {
        onApplyBrainOutcome(
          target,
          {
            nextMood: target.dialogueIrritation >= 65 ? 'COMBAT' : 'CONFRONTING',
            duration: 6.5,
            statusLabel: target.dialogueIrritation >= 65 ? 'HOSTILE' : 'CONFRONTING',
          },
          player
        );
      }
      return;
    }

    const calmBonus =
      p === 'friendly' ? 56 : p === 'nervous' ? 50 : p === 'stoic' ? 46 : p === 'grumpy' ? 38 : 36;
    const playerFoughtTarget =
      !isFriendlyGroup &&
      !targetFightingOther &&
      (target.aiMood === 'COMBAT' ||
        target.aiMood === 'CONFRONTING' ||
        (worldTime > 0 && worldTime - target.lastHitByPlayerTime < 14.0) ||
        (target.timesKnockedOut > 0 && target.postKoPeaceTimer > 0));

    target.dialogueIrritation = Math.max(0, target.dialogueIrritation - calmBonus);
    target.dialogueFear = Math.max(0, target.dialogueFear - 38);
    target.dialogueRapport = THREE.MathUtils.clamp(target.dialogueRapport + 14, -100, 100);
    target.losingDefuseAttempted = false;
    target.obeyingPlayer = false;
    target.obeyOrder = 'NONE';
    target.obeyTimer = 0;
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
    } else if (targetFightingOther) {
      // Intervened in NPC-vs-NPC conflict: do NOT mark player as attacker or set WATCHING YOU
      const npcOpponentId = target.aiTargetActorId ?? undefined;
      outcome = {
        nextMood: 'CALM',
        duration: 8.5,
        statusLabel: 'EASING UP',
        standDownTargetId: npcOpponentId,
      };
      replyGesture = p === 'nervous' ? 'HANDS_UP' : 'CALM_PALMS';
      replyTone = 'calm';
    } else {
      clearReputationLinksForTarget(reputation, target.id);
      if (playerFoughtTarget) {
        target.postFightDefusesUsed++;
        target.defusedAfterFightUntil = worldTime + 12.0;
        target.truceWatchTimer = 12.0;
        outcome = {
          nextMood: 'WARY',
          duration: 12.0,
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

    const replyText = getCueReply(p, 'DEFUSE', cue, isTense);
    target.queueReply(0.34, replyText, replyTone, replyGesture, 2.8);
    onApplyBrainOutcome(target, outcome, player);
    return;
  }

  if (action === 'DISMISS_NPC') {
    const isYielding =
      target.obeyingPlayer ||
      target.aiMood === 'SCARED' ||
      target.aiMood === 'CORNERED' ||
      target.aiStatusLabel === 'OBEYING' ||
      target.aiStatusLabel === 'TRYING TO DEFUSE';
    const dismissChance = target.obeyingPlayer
      ? 1.0
      : isYielding || p === 'nervous' || p === 'friendly'
      ? 0.94
      : p === 'stoic'
      ? 0.65
      : 0.48;
    if (Math.random() >= dismissChance) {
      target.dialogueIrritation = THREE.MathUtils.clamp(target.dialogueIrritation + 18, 0, 100);
      target.queueReply(
        0.34,
        pickDialogueLine(REFUSAL_DISMISS_LINES[p]),
        'hostile',
        p === 'proud' ? 'CHEST_THUMP' : 'DISMISS',
        2.6
      );
      onApplyBrainOutcome(
        target,
        { nextMood: 'CONFRONTING', duration: 4.5, statusLabel: 'CONFRONTING' },
        player
      );
      return;
    }

    clearReputationLinksForTarget(reputation, target.id);
    target.dialogueIrritation = Math.max(0, target.dialogueIrritation - 28);
    target.dialogueFear = Math.max(0, target.dialogueFear - 30);
    target.obeyingPlayer = false;
    target.obeyOrder = 'NONE';
    target.obeyMoveMode = 'NONE';
    target.obeyHandsUp = false;
    target.obeyUnderThreat = false;
    target.unwatchedCaptiveTimer = 0;
    target.obeyTimer = 0;
    target.sittingBenchId = null;
    target.sittingSeatIdx = -1;
    target.movement.releaseBenchSeat(true);
    target.movement.setCrouchWanted(false);
    target.combat.setAttackModeHeld(false);
    outcome = {
      nextMood: 'CALM',
      duration: 9.0,
      statusLabel: target.handsTied ? 'TIED UP' : 'WALKING AWAY',
      standDownTargetId: target.id,
    };
    replyGesture = target.handsTied ? 'NONE' : p === 'nervous' ? 'HANDS_UP' : 'DISMISS';
    replyTone = target.handsTied || p === 'nervous' ? 'scared' : 'calm';
    const replyText = target.handsTied
      ? "Wait—you're just leaving my hands tied?!"
      : getCueReply(p, 'DISMISS_NPC', cue, isTense);
    target.queueReply(0.32, replyText, replyTone, replyGesture, 2.6);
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

    if (
      p === 'nervous' &&
      (target.dialogueAntagonizeCount >= 2 || (action === 'ANTAGONIZE' && dist < 1.85))
    ) {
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

    const replyText = getCueReply(p, action, cue, isTense || target.dialogueIrritation >= 45);
    target.queueReply(0.35, replyText, replyTone, replyGesture, 2.8);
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
      if (tFriendly) continue;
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
        (isFightContext ? 14 : 0);

      const shouldFleeNow =
        tp === 'nervous' &&
        (th.dialogueThreatenCount >= 2 || hpRatio < 0.5 || th.dialogueFear >= 82);

      // Proud, grumpy & stoic NPCs resist intimidation unless genuinely outmatched or hurt
      const obeyChance =
        tp === 'nervous'
          ? 0.92
          : tp === 'friendly' && !tFriendly
          ? THREE.MathUtils.clamp(0.55 + intimidatingAura * 0.005, 0.45, 0.92)
          : tp === 'stoic'
          ? THREE.MathUtils.clamp(0.32 + intimidatingAura * 0.005 + (hpRatio < 0.65 ? 0.22 : 0), 0.25, 0.82)
          : THREE.MathUtils.clamp(0.22 + intimidatingAura * 0.0045 + (hpRatio < 0.55 ? 0.24 : 0), 0.18, 0.72);

      const shouldObey = !shouldFleeNow && !tFriendly && Math.random() < obeyChance;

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
        th.obeyingPlayer = true;
        th.obeyOrder = 'HANDS_UP';
        th.obeyMoveMode = 'STAND';
        th.obeyHandsUp = true;
        th.obeyUnderThreat = true;
        th.unwatchedCaptiveTimer = 0;
        th.captiveWaitTalkCooldown = 7.0 + Math.random() * 4.0;
        th.unwatchedEscapeThreshold =
          tp === 'proud' ? 2.1 : tp === 'grumpy' ? 2.5 : tp === 'stoic' ? 3.2 : 3.8;
        th.obeyTimer = 999;
        thOutcome = {
          nextMood: 'WARY',
          duration: 999,
          statusLabel: 'OBEYING',
          standDownTargetId: th.id,
        };
        thGesture = 'NONE';
        thTone = 'scared';
      } else if (tp === 'proud' || tp === 'grumpy') {
        if (
          th.dialogueThreatenCount >= 2 ||
          th.aiMood === 'CONFRONTING' ||
          th.dialogueIrritation >= 64
        ) {
          thOutcome = { nextMood: 'COMBAT', duration: 13.0, statusLabel: 'HOSTILE' };
          thGesture = 'THREATEN_FINGER';
          thTone = 'hostile';
        } else {
          thOutcome = { nextMood: 'CONFRONTING', duration: 5.5, statusLabel: 'CONFRONTING' };
          thGesture = 'CHEST_THUMP';
          thTone = 'hostile';
        }
      } else if (th.dialogueThreatenCount >= 2 && th.dialogueIrritation >= 58 && !tFriendly) {
        thOutcome = { nextMood: 'COMBAT', duration: 10.0, statusLabel: 'HOSTILE' };
        thGesture = 'THREATEN_FINGER';
        thTone = 'hostile';
      } else {
        thOutcome = { nextMood: 'CONFRONTING', duration: 5.0, statusLabel: 'CONFRONTING' };
        thGesture = 'POINT';
        thTone = 'hostile';
      }

      const replyText = getCueReply(tp, 'THREATEN', cue, shouldFleeNow || shouldObey);
      th.queueReply(0.32 + i * 0.42, replyText, thTone, thGesture, 2.8);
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
    if (isRivalGang(w, loser)) continue;
    if (w.aiMood === 'COMBAT' && w.aiTargetActorId === loser.id) {
      const forgiveChance = w.groupId === 'rts_crew' ? 0.72 : 0.90;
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
      w.socialFocusPassiveOnly = false;

      const rivalWithFighter = isRivalGang(w, nearestFighter);
      if (rivalWithFighter) {
        w.say(pickDialogueLine(WITNESS_HECKLE_LINES), 'hostile', 2.4);
        w.triggerGesture(w.personality === 'proud' ? 'CHEST_THUMP' : 'POINT', 0.95, 0.9);
      } else if (w.personality === 'nervous') {
        w.say(pickDialogueLine(WITNESS_PANIC_LINES), 'scared', 2.4);
        w.triggerGesture('HANDS_UP', 1.0, 0.9);
      } else if (w.personality === 'friendly' || w.personality === 'stoic') {
        w.say(pickDialogueLine(WITNESS_DEFUSE_LINES), 'calm', 2.6);
        w.triggerGesture('CALM_PALMS', 1.05, 0.95);
        if (
          nearestFighter.role !== 'player' &&
          nearestFighter.aiMood === 'CONFRONTING' &&
          nearestFighter.groupId !== 'rts_crew' &&
          nearestFighter.groupId !== 'player_lks' &&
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
        (a.groupId === 'player_lks' && b.groupId === 'rts_crew') ||
        (a.groupId === 'rts_crew' && b.groupId === 'player_lks');

      a.ambientChatCooldown = 12 + Math.random() * 11;
      b.ambientChatCooldown = 12 + Math.random() * 11;

      if (rivalCrews) {
        a.say(pickDialogueLine(AMBIENT_RIVAL_LINES), 'hostile', 2.4);
        a.triggerGesture('POINT', 0.95, 0.85);
        b.queueReply(0.45, pickDialogueLine(AMBIENT_RIVAL_LINES), 'hostile', 'THREATEN_FINGER', 2.4);
        if (
          a.postKoPeaceTimer <= 0 &&
          b.postKoPeaceTimer <= 0 &&
          !a.obeyingPlayer &&
          !b.obeyingPlayer
        ) {
          const escalateFight =
            a.temperament === 'aggressive' ||
            b.temperament === 'aggressive' ||
            Math.random() < 0.6;
          brainA.applySocialDialogueOutcome(
            {
              nextMood: escalateFight ? 'COMBAT' : 'CONFRONTING',
              duration: escalateFight ? 10.0 : 4.2,
              statusLabel: escalateFight ? 'HOSTILE' : 'BEEFING',
            },
            b,
            worldTime
          );
          brainB.applySocialDialogueOutcome(
            {
              nextMood: escalateFight ? 'COMBAT' : 'CONFRONTING',
              duration: escalateFight ? 10.0 : 4.2,
              statusLabel: escalateFight ? 'HOSTILE' : 'BEEFING',
            },
            a,
            worldTime
          );
        }
      } else if (
        (a.personality === 'proud' || a.personality === 'grumpy') &&
        b.groupId !== a.groupId &&
        Math.random() < 0.36
      ) {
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
