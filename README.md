# Pulso — Horologia do Tempo

Planejador pessoal visual baseado em linha do tempo contínua, com separação clara entre **Prazo Único** e **Contínuas**, importação nativa do **TickTick**, captura rápida em PT-BR e sincronização privada com sua conta GitHub (Gist secreto).

## 1. Publicar no GitHub (grátis com GitHub Pages)

1. Crie um repositório no GitHub (ex.: `pulso`).
2. Na pasta do projeto, conecte e envie:
   ```bash
   git remote add origin https://github.com/SEU_USUARIO/pulso.git
   git push -u origin main
   ```
3. No repositório do GitHub, abra **Settings → Pages → Source** e escolha **GitHub Actions**.
4. Em ~30 segundos seu app estará no ar em `https://SEU_USUARIO.github.io/pulso/`.

## 2. Usar no celular como App (PWA)

- **iPhone (Safari)**: abra o link do GitHub Pages → toque em **Compartilhar** → **Adicionar à Tela de Início**.
- **Android (Chrome)**: abra o link → toque em **Instalar aplicativo** / **Adicionar à tela inicial**.

## 3. Sincronização de conta (PC ↔ Celular)

Sem servidor pago ou configuração complexa — usa um **Gist privado** na sua própria conta do GitHub:
1. No app, abra **`⋯` → Ajustes, Sincronização & Temas**.
2. Clique em **Criar token (só Gists)** no GitHub, gere um token apenas com a permissão `gist` e cole no Pulso.
3. Repita no celular com o mesmo token — suas tarefas, notas, hábitos, templates e temas sincronizam automaticamente entre dispositivos.
