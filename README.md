# Emelle — Atlas Metropolitano Interativo (Reino de Toliv, 2026)

Mapa interativo em tela cheia da capital fictícia **Emelle** (~450.000 habitantes), desenvolvido para campanhas de RPG/roleplay com visualizações **2D**, **2.5D** e **3D Livre (WebGL / Three.js)**.

## Recursos Principais

- **Navegação fluida** (desktop e toque em dispositivos móveis) pelos 15 distritos, 24.610 imóveis catalogados, ruas nomeadas, linhas de transporte público e camadas temáticas (riqueza, educação, criminalidade).
- **Modo Jogador (somente leitura)** e **Modo Gestor** (edição de imóveis, pontos de interesse, ruas, linhas de transporte e camadas).
- **Visualizador 3D Livre** com:
  - Fachadas arquitetônicas nórdicas (dia/noite) e fichas com fachada vetorial SVG sincronizada.
  - **Modo A Bordo (`🚋 A Bordo`):** embarque em primeira pessoa no *Bonde R1 (Ringlinjen)*, *Trem Räls (TTK)*, *Carga Porto (Hamnbanan)* e *Balsa B1*.
  - **Modo Explorar a Rua (`🚶 Rua`):** caminhada e bicicleta em primeira pessoa com clique no chão estilo Street View.
  - Marcos metropolitanos: Palácio Real, Estações *Emelle Station* e *Riksplan*, *Toliv Nationalarena*, Aeroporto Internacional (EME), Complexo Portuário (*Emelle Internationella Hamn*), Hospital Universitário, Parque Botânico, Terminal de Cruzeiros e Parque Eólico Offshore.

## Links de Uso (GitHub Pages)

- **Acesso padrão (Jogadores — sem botão de edição no menu):** `https://<seu-usuario>.github.io/<seu-repositorio>/`
- **Link travado extra (bloqueia também o atalho de gestão):**
  `https://<seu-usuario>.github.io/<seu-repositorio>/?mode=view&lock=1`

> **Dica do Mestre:** o **Modo Gestor** fica oculto no menu superior. Para ativar ou sair da gestão, pressione **`Ctrl + Shift + G`** (ou `Cmd + Shift + G` no macOS).

## Execução Local (com salvamento automático no Modo Gestor)

```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1 -Port 8766
```

Depois abra `http://localhost:8766/index.html`.
