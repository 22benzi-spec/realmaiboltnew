# 用 GitHub Actions 发布原型到宝塔 Nginx

只监听 `cursor/refund-amount-breakdown` 分支的推送。GitHub 使用 Node.js 22 执行 `npm ci` 和 `npm run build`，包括项目原有的 Supabase 配置检查和 TypeScript 检查。只有打包成功、`dist/index.html` 存在且非空，才会把 `dist` 内的文件发给服务器。无需上传本地的 `dist.zip`。

## 1. 确认服务器能接收部署

- 原型站的 Nginx 根目录是 `/www/webs/dist`。首次切换前，确认该目录含有正常的 `index.html`，并保留原站配置。
- 在宝塔「系统 → SSH 管理」确认 SSH 和密钥登录已开启，记下实际 **SSH 端口**。旧版面板从「安全」进入。[宝塔 SSH 管理文档](https://docs.bt.cn/user-guide/system/ssh/)
- GitHub 托管运行器需要能连到服务器的 SSH 地址和端口。若仅允许内网或固定来源 IP，请先确认可用的网络访问策略，保留防火墙和安全组限制。
- 脚本使用 Linux 的 Bash、OpenSSH、GNU tar、GNU coreutils 和 flock。首次切换还需要 Python 3 和支持 `renameat2` 的系统。服务器无需安装 Node.js 或 Git。

## 2. 在 Windows 上生成部署专用密钥

在本机 PowerShell 运行以下命令。提示输入密钥口令时连续按两次回车，供自动任务使用。若已有同名密钥，请保留它，确认用途后再继续。

```powershell
$sshDir = Join-Path $HOME '.ssh'
New-Item -ItemType Directory -Path $sshDir -Force | Out-Null
$key = Join-Path $sshDir 'realmaiboltnew_actions'
if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath "$key.pub")) { throw '已有同名密钥，请勿覆盖' }
ssh-keygen -t ed25519 -C 'realmaiboltnew-actions' -f $key
Get-Content -LiteralPath "$key.pub"
```

最后一行输出的是**部署公钥**，以 `ssh-ed25519` 开头，下一步只粘贴这一整行。无 `.pub` 后缀的文件是**部署私钥**，仅填到第 4 步的 GitHub Secret。请勿发到聊天、放到网站目录或提交到仓库。

## 3. 在宝塔安装接收脚本

通过宝塔「文件」把本项目的 [prototype-deploy.sh](./prototype-deploy.sh) 上传至 `/root/prototype-deploy.sh`。确认是本项目的脚本后，在宝塔的 root 终端执行以下两行。第一行处理 Windows 换行符。

```bash
sed -i 's/\r$//' /root/prototype-deploy.sh
bash /root/prototype-deploy.sh install
```

按提示粘贴第 2 步的**部署公钥**。安装成功后，保存终端输出的 `DEPLOY_HOST_KEY=` 等号后面的完整内容，包括 `ssh-ed25519` 和后面的公钥。它是**服务器主机公钥**，用于确认 GitHub 连到了正确的服务器。

安装仅执行一次。脚本会创建专用用户和组 `realmdeploy`、主目录 `/home/realmdeploy` 和独立发布目录 `/www/webs/.realmdeploy`。如果这些名称或目录已被占用，安装会停止，请勿删除已有目录。部署密钥受 [OpenSSH 命令限制](https://man.openbsd.org/sshd.8#AUTHORIZED_KEYS_FILE_FORMAT)，只能调用接收脚本。安装不会修改 Nginx 或现有网站文件。

## 4. 在 GitHub 仓库填写四项配置

打开仓库的 **Settings → Secrets and variables → Actions**。以下链接均指向 `22benzi-spec/realmaiboltnew`。只有可信人员应有权限修改部署工作流。

| 位置 | 名称 | 填写的值 |
| --- | --- | --- |
| [Secrets](https://github.com/22benzi-spec/realmaiboltnew/settings/secrets/actions) | `DEPLOY_HOST` | SSH 可直连的服务器 IP 或主机名，去掉协议、端口和路径 |
| Secrets | `DEPLOY_SSH_KEY` | Windows 上 `$HOME\.ssh\realmaiboltnew_actions` 的完整私钥，保留首尾标记和换行 |
| [Variables](https://github.com/22benzi-spec/realmaiboltnew/settings/variables/actions) | `DEPLOY_PORT` | 宝塔显示的实际 SSH 端口，例如 `22` |
| Variables | `DEPLOY_HOST_KEY` | 第 3 步服务器输出的主机公钥，去掉 `DEPLOY_HOST_KEY=` 前缀 |

分别用 **New repository secret** 和 **New repository variable** 添加。不要填写 root 密码或宝塔面板端口。参考 [GitHub 密钥说明](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets) 和 [变量说明](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)。

## 5. 首次发布成功后再切换站点

1. 让 [deploy.yml](./workflows/deploy.yml) 随项目提交并推送到 `cursor/refund-amount-breakdown`。在 [仓库 Actions](https://github.com/22benzi-spec/realmaiboltnew/actions) 打开 **Deploy prototype**，确认 `build`、`deploy` 都成功。若 `build` 报错，先保留原站点，等代码通过构建后再推送。
2. 在宝塔终端运行 `ls -l /www/webs/.realmdeploy/current/index.html`，检查新版本已就绪，并确认 Nginx 可以读取符号链接。
3. 首次启用时由管理员执行一次 `bash /home/realmdeploy/prototype-deploy.sh activate`。脚本将原目录保留为 `/www/webs/dist.before-realmdeploy`，通过 [Linux 目录交换](https://man7.org/linux/man-pages/man2/rename.2.html) 将 `/www/webs/dist` 切换为指向 `.realmdeploy/current` 的符号链接。原有 Nginx 配置和访问地址保持不变。
4. 强制刷新原型网站，确认入口页面及 JS、CSS 均能加载。项目使用 [Hash 路由](https://router.vuejs.org/zh/guide/essentials/history-mode.html)，无需增加 Vue 伪静态规则。

以后每次推送都会自动执行相同流程。服务器先在新目录解包，通过检查后切换 `current`，保留本次和上次发布的目录。请勿把手动维护的文件放进这些发布目录。
