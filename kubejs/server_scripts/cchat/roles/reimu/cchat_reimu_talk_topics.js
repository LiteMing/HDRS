// priority: -5
// SPDX-FileCopyrightText: 2026 LiteMing
// SPDX-License-Identifier: AGPL-3.0-or-later
// 灵梦／魔理沙内容示例；仅随显式 reimu 内容部署，不属于通用会话运行时。
(function () {
    function matchName(entityName, kw) {
        if (!entityName) return false;
        return entityName.toLowerCase().indexOf(kw.toLowerCase()) >= 0;
    }

    const REIMU_MARISA_TOPICS = [
        "博丽神社冷清的香油钱与今天的茶点",
        "魔法森林里新发现的怪异蘑菇与魔法实验",
        "刚才那个在周围晃悠的玩家到底在折腾什么",
        "幻想乡最近是否平静，有没有异变的苗头",
        "今天天气不错，要不要找个暖和的地方打盹",
        "研制新的符卡与弹幕对决切磋"
    ];

    global.cchatNpcEncounterTopic = function (nameA, nameB, scene) {
        let isReimuMarisa = (
            (matchName(nameA, "灵梦") || matchName(nameA, "reimu")) &&
            (matchName(nameB, "魔理沙") || matchName(nameB, "marisa"))
        ) || (
            (matchName(nameB, "灵梦") || matchName(nameB, "reimu")) &&
            (matchName(nameA, "魔理沙") || matchName(nameA, "marisa"))
        );

        if (isReimuMarisa) {
            let topics = REIMU_MARISA_TOPICS.filter(topic =>
                topic !== "今天天气不错，要不要找个暖和的地方打盹" ||
                (scene && scene.isNight === false && scene.isRaining === false));
            let idx = Math.floor(Math.random() * topics.length);
            return topics[idx];
        }

        return '';
    };
})();
