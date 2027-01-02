# BobbyFilm 创作者社区 · 独立服务

适用于受邀的小型团队。Node.js 22.18+，无需安装 npm 依赖。从解压目录执行命令。先用临时身份跑包内自检。

    node --test scripts/creator-service.test.mjs

## 建立独立服务

以非管理员用户运行。下例为 PowerShell。私有目录放在解压目录外，限制为仅服务运行账号可读写。在多用户 Windows 机器上单独检查 NTFS 权限。审核员先创建，之后可按需新增成员。

    $private = Join-Path $env:LOCALAPPDATA 'BobbyFilm-Creators-Private'
    node scripts/creator-members.mjs add "$private" review moderator "$private/review.json"
    node scripts/creator-members.mjs add "$private" author member "$private/author.json"
    node scripts/creator-members.mjs add "$private" reader member "$private/reader.json"
    node scripts/creator-service.mjs "$private/data" "$private/members.json" 4511

在另一个 PowerShell 窗口指定私有目录，先检查连接。要启动桌面端，在命令末尾追加 BobbyFilm.exe 的完整路径。请先从托盘退出旧会话。

    $private = Join-Path $env:LOCALAPPDATA 'BobbyFilm-Creators-Private'
    node scripts/creator-client.mjs http://127.0.0.1:4511 "$private/author.json"

各成员在 BobbyFilm 社区设置昵称。作者投稿后由其他审核员审核，批准后成员可关注、评论与复用。技能、插件投稿提供链接，不会自动执行内容。账号属于邀请制，无公开注册、找回密码及开放平台账号互通。

## 成员管理

替换泄露的邀请文件或重新激活原身份时请选同一角色和新的输出文件名。停用保留身份及作品，避免旧 ID 被重复分配。下次请求即生效，已开始的传输可继续完成。不能停用最后一位审核员。

    node scripts/creator-members.mjs disable "$private" reader
    node scripts/creator-members.mjs rotate "$private" reader member "$private/reader2.json"

停服后将 members.json 和 data 整体备份到访问受控的私有位置。恢复时先停服并整体还原，重新轮换恢复过的成员密钥后再开放访问。不要在日志、聊天、安装包中携带凭据、数据目录和附件。每个成员只使用自己的邀请文件。若停机留下锁文件，先确认所有写进程已退出并备份数据，再处理遗留锁。

## 跨设备接入条件

本包只监听回环地址。本轮按本机部署验证，不自动开放网络。后续在受控服务器上用进程管理器运行同一命令，入口需另配可信 HTTPS、认证请求限流和备份。示例为同机 Caddy 的站点配置，域名需替换，勿直接把 4511 端口开放给公网。

    creators.example.org {
        @community path /v1/creators /v1/creators/media /v1/creators/media/*
        handle @community {
            request_body {
                max_size 106MB
            }
            reverse_proxy 127.0.0.1:4511
        }
        respond 404
    }

只通过受信渠道向成员分发单个邀请文件，成员通过独立渠道确认服务域名，再将上面的客户端地址改为 https://creators.example.org。禁止在反向代理记录 Authorization。附件限 100 MiB，单目录作品和互动 JSON 总计低于 10 MiB。单机文件存储不适用于多副本并发部署。正式上线前须验证域名证书、不同设备接入、限流、存储配额和恢复。
