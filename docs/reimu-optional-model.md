# ReSt 灵梦 A / B

角色 A 与角色 B 使用不同的实体。两者各自保存自己的 MMD 绑定和已提交的形态键。

| 角色 | 模型目录 | 安装位置 |
| --- | --- | --- |
| A | `宝改-靈夢` | 基础客户端的 `3d-skin/EntityPlayer` |
| B | `博麗霊夢 ver3.00 · 触摸与战损` | 服务端本地和获授权的可选客户端 |

给两个已经放好的实体分别添加 `rest_reimu_a` 和 `rest_reimu_b` 标签，再由管理员绑定模型。

```mcfunction
/mmdskin state set @e[tag=rest_reimu_a,limit=1] "宝改-靈夢"
/mmdskin state set @e[tag=rest_reimu_b,limit=1] "博麗霊夢 ver3.00 · 触摸与战损"
```

服务端 `kubejs/config/body_contact_optional_models.json` 以模型目录名为键，值为允许操作的玩家 UUID。修改后执行 `/reload`。同一名单控制 CreatureChat 的「身体接触」按钮、开屏、换目标、持续操作和物品穿戴。B 原有的接触与拆卸判定仍适用。

## 可选补丁

基础客户端保留 A。B 的客户端安装器需要 Python 3.11 或更新版本，以及本机已经取得授权的 B 模型目录。模型作者的随附条款禁止再分发，补丁只提供安装器和此说明。

```powershell
py -3 .\install-reimu-optional-model.py --source "D:\已有模型\博麗霊夢 ver3.00 · 触摸与战损" --game-dir "D:\Minecraft\归家之梦ReSt"
```

安装器会复制 PMX、侧车、纹理、模型动画和原作者条款。如果目标实例已经有同样的文件，可以重复运行。启动两个客户端时只在获授权的客户端应用可选补丁。

## 验收

让两个玩家在相同位置观察 A 和 B。确认双方都能看到 A。标准客户端应看到 B 的普通实体，且 B 没有 PMX 触摸提示或 CreatureChat 触摸按钮。获授权且装了 B 的客户端打开触摸界面后，Ctrl 向上取下蝴蝶结，确认获得一个发带。用 ItemDrag 取出该发带，在原头饰位置右键，确认发带扣除且蝴蝶结恢复。
