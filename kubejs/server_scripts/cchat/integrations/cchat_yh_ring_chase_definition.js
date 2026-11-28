// priority: 105
// Generated capability definition.
global.cchatActionDefinitions = global.cchatActionDefinitions || {};
global.cchatActionDefinitions["yh_ring_chase"] = {
  "id": "yh_ring_chase",
  "name": "YH 环形追逐航线",
  "version": 1,
  "integration": {
    "id": "youkai_homecoming",
    "name": "Youkai Homecoming"
  },
  "execution": {
    "contexts": [
      "fsm",
      "scene",
      "story"
    ],
    "actor": "required",
    "resources": [
      "body"
    ]
  },
  "runtime": {
    "kind": "script_capability",
    "api": "YHFlight v2",
    "result": "运行时建立或复用与绑定玩家的原生战斗，从当前位置接入最近航点并循环；战斗结束不等于剧情胜利"
  },
  "parameters": [
    {
      "id": "dimension",
      "name": "航线维度",
      "type": "string",
      "required": true
    },
    {
      "id": "waypoints",
      "name": "有序航点",
      "type": "string_list",
      "format": "waypoints",
      "required": true
    },
    {
      "id": "loop",
      "name": "循环航线",
      "type": "boolean",
      "default": true
    },
    {
      "id": "facing",
      "name": "飞行朝向",
      "type": "enum",
      "default": "TARGET",
      "options": [
        {
          "id": "TARGET",
          "name": "面向战斗目标（无目标时面向航向）"
        },
        {
          "id": "TRAVEL",
          "name": "面向飞行方向"
        }
      ]
    },
    {
      "id": "cruise_speed",
      "name": "巡航速度",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 4,
      "unit": "格/tick",
      "step": 0.01
    },
    {
      "id": "max_speed",
      "name": "最大速度",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 4,
      "unit": "格/tick",
      "step": 0.01
    },
    {
      "id": "max_acceleration",
      "name": "最大加速度",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 4,
      "unit": "格/tick²",
      "step": 0.01
    },
    {
      "id": "look_ahead",
      "name": "曲线前瞻距离",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 128,
      "unit": "格",
      "step": 0.5
    },
    {
      "id": "arrival_radius",
      "name": "航点到达半径",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 32,
      "unit": "格",
      "step": 0.5
    },
    {
      "id": "target_distance",
      "name": "理想敌我距离",
      "type": "number",
      "min": 0,
      "exclusive_min": true,
      "max": 256,
      "unit": "格",
      "step": 1
    },
    {
      "id": "distance_speed_factor",
      "name": "距离变速系数",
      "type": "number",
      "min": 0,
      "max": 4,
      "step": 0.01
    }
  ]
};
