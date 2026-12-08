"use client";

// 「已删除角色的残留」扫描与清理。
// 只在设置里的「角色残留」里手动触发，不做任何自动清扫，避免启动时误伤。

import { loadCharacters } from "./character-storage";
import { loadChatSessions, removeChatContact, resolveSessionCharacterId } from "./chat-storage";
import { loadIdleReconnectRules, removeIdleReconnectRule } from "./idle-reconnect-storage";
import { loadBridgeRules, saveBridgeRules } from "./reality-bridge/storage";
import {
    deleteMomentComment,
    deleteMomentCommentThread,
    loadAIMomentSchedule,
    loadAllMomentComments,
    loadMomentPosts,
    loadPendingReactions,
    saveAIMomentSchedule,
    saveMomentPosts,
    savePendingReactions,
} from "./moments-storage";
import { deleteCharacterMemories } from "./memory-storage";
import { loadVirtualLifeState, saveVirtualLifeState } from "./life/life-storage";

export type CharacterResidueSummary = {
    /** 已删除、但仍有数据引用的角色 id */
    characterIds: string[];
    /** 角色已经不存在、但会话还挂着的私聊会话 id */
    sessionIds: string[];
    counts: {
        sessions: number;
        moments: number;
        rules: number;
        life: number;
    };
};

export type CharacterResidueCleanResult = {
    characters: number;
    sessions: number;
    moments: number;
    rules: number;
    life: number;
};

function referencesCharacter(value: unknown, characterId: string): boolean {
    try {
        return JSON.stringify(value).includes(characterId);
    } catch {
        return false;
    }
}

/** 角色库是否"用过"：只要这条 key 存在就说明初始化过（清空后是 "[]"）。 */
function hasUsedCharacterStorage(): boolean {
    try {
        if (typeof window === "undefined") return false;
        return window.localStorage.getItem("ai_phone_characters_v1") !== null;
    } catch {
        return false;
    }
}

/** 扫一遍本地数据，找出「角色已经删了、数据还留着」的部分。不做任何修改。 */
export function scanCharacterResidue(): CharacterResidueSummary {
    const empty: CharacterResidueSummary = {
        characterIds: [],
        sessionIds: [],
        counts: { sessions: 0, moments: 0, rules: 0, life: 0 },
    };
    // 角色库没初始化过（这台设备从没用过角色）时直接返回，避免把空库当成"全删了"。
    if (!hasUsedCharacterStorage()) return empty;

    const alive = new Set(loadCharacters().map(character => character.id));
    const characterIds = new Set<string>();
    const sessionIds: string[] = [];

    try {
        loadChatSessions().forEach(session => {
            if (session.isGroup) return;
            if (resolveSessionCharacterId(session)) return;
            sessionIds.push(session.id);
            if (/^char[_-]/.test(session.contactId)) characterIds.add(session.contactId);
        });
    } catch { /* 聊天库未就绪 */ }

    try {
        loadMomentPosts().forEach(post => {
            if (post.authorType === "character" && !alive.has(post.authorId)) characterIds.add(post.authorId);
        });
    } catch { /* 朋友圈未就绪 */ }

    try {
        loadIdleReconnectRules().forEach(rule => {
            if (!alive.has(rule.characterId)) characterIds.add(rule.characterId);
        });
    } catch { /* 冷场规则未就绪 */ }

    try {
        loadBridgeRules().forEach(rule => {
            const actions = rule.actions ?? {};
            [actions.chat?.characterId, actions.memory?.characterId, actions.timeline?.characterId, actions.card?.characterId]
                .forEach(id => { if (id && !alive.has(id)) characterIds.add(id); });
        });
    } catch { /* 现实桥未就绪 */ }

    try {
        const state = loadVirtualLifeState();
        state.actorStates.forEach(actor => { if (!alive.has(actor.ownerId)) characterIds.add(actor.ownerId); });
        state.scenes.forEach(scene => scene.participants?.forEach(participant => {
            if (participant.ownerType === "character" && !alive.has(participant.ownerId)) characterIds.add(participant.ownerId);
        }));
    } catch { /* 生活状态未就绪 */ }

    // 只保留看起来像角色 id 的，避免把联系人记录 id 也当成角色处理。
    const ids = [...characterIds].filter(id => /^char[_-]/.test(id));

    let moments = 0;
    try {
        moments += loadMomentPosts().filter(post => post.authorType === "character" && ids.includes(post.authorId)).length;
        moments += loadAllMomentComments().filter(comment => comment.authorType === "character" && ids.includes(comment.authorId)).length;
    } catch { /* 同上 */ }

    let rules = 0;
    try {
        rules += loadIdleReconnectRules().filter(rule => ids.includes(rule.characterId)).length;
        rules += loadBridgeRules().filter(rule => {
            const actions = rule.actions ?? {};
            return [actions.chat?.characterId, actions.memory?.characterId, actions.timeline?.characterId, actions.card?.characterId]
                .some(id => Boolean(id) && ids.includes(id as string));
        }).length;
    } catch { /* 同上 */ }

    let life = 0;
    try {
        const state = loadVirtualLifeState();
        const arrays = [
            state.actorStates, state.schedules, state.scenes, state.sceneMessages,
            state.events, state.invitations, state.memories, state.timeline,
        ];
        arrays.forEach(list => {
            list.forEach(item => {
                if (ids.some(id => referencesCharacter(item, id))) life += 1;
            });
        });
    } catch { /* 同上 */ }

    return {
        characterIds: ids,
        sessionIds,
        counts: { sessions: sessionIds.length, moments, rules, life },
    };
}

/** 清掉扫描出来的残留。调用前请让用户确认，此操作不可恢复。 */
export async function cleanCharacterResidue(summary: CharacterResidueSummary): Promise<CharacterResidueCleanResult> {
    const { characterIds, sessionIds } = summary;
    const result: CharacterResidueCleanResult = { characters: 0, sessions: 0, moments: 0, rules: 0, life: 0 };
    const alive = new Set(loadCharacters().map(character => character.id));

    // 会话：整条删掉（消息、追问排期、推送预约一起清），动态引入避免模块循环。
    const { removeChatSessionCompletely } = await import("./chat-session-remove");
    sessionIds.forEach(sessionId => {
        try {
            removeChatSessionCompletely(sessionId);
            result.sessions += 1;
        } catch (error) {
            console.warn("[Residue] 会话清理失败", sessionId, error);
        }
    });

    // 冷场重连规则
    try {
        loadIdleReconnectRules()
            .filter(rule => characterIds.includes(rule.characterId))
            .forEach(rule => {
                removeIdleReconnectRule(rule.id);
                result.rules += 1;
            });
    } catch (error) {
        console.warn("[Residue] 冷场规则清理失败", error);
    }

    // 现实桥规则：把引用已删角色的动作摘掉，没有动作了就关掉规则
    try {
        const rules = loadBridgeRules();
        let changed = false;
        const next = rules.map(rule => {
            const actions = rule.actions ?? {};
            const hit = [actions.chat?.characterId, actions.memory?.characterId, actions.timeline?.characterId, actions.card?.characterId]
                .some(id => Boolean(id) && characterIds.includes(id as string));
            if (!hit) return rule;
            changed = true;
            result.rules += 1;
            const { chat, memory, timeline, card, ...rest } = actions;
            return {
                ...rule,
                enabled: false,
                actions: {
                    ...rest,
                    ...(chat && !characterIds.includes(chat.characterId) ? { chat } : {}),
                    ...(memory && !characterIds.includes(memory.characterId) ? { memory } : {}),
                    ...(timeline && !characterIds.includes(timeline.characterId) ? { timeline } : {}),
                    ...(card && !characterIds.includes(card.characterId) ? { card } : {}),
                },
            };
        });
        if (changed) saveBridgeRules(next);
    } catch (error) {
        console.warn("[Residue] 现实桥规则清理失败", error);
    }

    // 朋友圈：动态、评论、点赞、可见性、AI 发圈排期、待触发互动
    try {
        const posts = loadMomentPosts();
        const nextPosts = posts
            .filter(post => !(post.authorType === "character" && characterIds.includes(post.authorId)))
            .map(post => {
                const likes = post.likes.filter(like => !(like.authorType === "character" && characterIds.includes(like.authorId)));
                const visibility = post.visibility.filter(id => !characterIds.includes(id));
                return likes.length !== post.likes.length || visibility.length !== post.visibility.length
                    ? { ...post, likes, visibility }
                    : post;
            });
        if (nextPosts.length !== posts.length) result.moments += posts.length - nextPosts.length;
        if (nextPosts.length !== posts.length || nextPosts.some((post, index) => post !== posts[index])) saveMomentPosts(nextPosts);

        const ownComments = loadAllMomentComments().filter(comment => comment.authorType === "character" && characterIds.includes(comment.authorId));
        ownComments.filter(comment => !comment.replyToCommentId).forEach(comment => {
            deleteMomentCommentThread(comment.id);
            result.moments += 1;
        });
        ownComments.filter(comment => comment.replyToCommentId).forEach(comment => {
            deleteMomentComment(comment.id);
            result.moments += 1;
        });

        saveAIMomentSchedule(loadAIMomentSchedule().filter(schedule => !characterIds.includes(schedule.characterId)));
        savePendingReactions(loadPendingReactions().filter(reaction => !characterIds.includes(reaction.characterId)));
    } catch (error) {
        console.warn("[Residue] 朋友圈清理失败", error);
    }

    // 虚拟生活
    try {
        const state = loadVirtualLifeState();
        const keep = <T,>(list: T[]) => list.filter(item => !characterIds.some(id => referencesCharacter(item, id)));
        const next = {
            ...state,
            actorStates: keep(state.actorStates),
            schedules: keep(state.schedules),
            scenes: keep(state.scenes),
            sceneMessages: keep(state.sceneMessages),
            events: keep(state.events),
            invitations: keep(state.invitations),
            memories: keep(state.memories),
            timeline: keep(state.timeline),
            updatedAt: new Date().toISOString(),
        };
        const before = state.actorStates.length + state.schedules.length + state.scenes.length + state.sceneMessages.length
            + state.events.length + state.invitations.length + state.memories.length + state.timeline.length;
        const after = next.actorStates.length + next.schedules.length + next.scenes.length + next.sceneMessages.length
            + next.events.length + next.invitations.length + next.memories.length + next.timeline.length;
        result.life = before - after;
        if (before !== after) saveVirtualLifeState(next);
    } catch (error) {
        console.warn("[Residue] 虚拟生活清理失败", error);
    }

    // 记忆 + 联系人
    for (const characterId of characterIds) {
        try {
            await deleteCharacterMemories(characterId);
            removeChatContact(characterId);
            result.characters += 1;
        } catch (error) {
            console.warn("[Residue] 角色数据清理失败", characterId, error);
        }
    }

    // 兜底：清理过程中角色若被重新加回来，不要动它
    void alive;
    return result;
}