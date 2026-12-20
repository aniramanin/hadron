# Hadron — LIASTRA

**O observatório virtual da LIASTRA: buscar e investigar o céu, conseguir as imagens e montar os pacotes que vão para o Astrometry.**

Projeto conjunto **LIASTRA Institute · LIASTRA Aerospace · ICBS**

**🔭 Abrir o Hadron:** https://aniramanin.github.io/hadron/
**🎯 Medir no Astrometry:** https://aniramanin.github.io/astrometry/

> Nas campanhas IASC, o Pan-STARRS fotografa o céu e o Astrometrica mede as imagens. Na LIASTRA, o **Hadron** faz o papel do observatório e o **Astrometry** faz a medição. Os dois rodam no navegador, sem instalar nada.

## O que o Hadron faz

1. **Planejar**: data, observatório (Pan-STARRS, ZTF, Pico dos Dias, Las Cumbres… ou qualquer local) e alvo. O alvo pode ser um asteroide ou cometa (posição no instante, IMCCE/Miriade), um objeto do céu profundo (CDS/Sesame), coordenadas ou um clique no **mapa do céu**, que mostra a eclíptica, a Via Láctea, o Sol, a Lua, a oposição e o horizonte. **Sugerir campos** procura as regiões com mais asteroides, e o SkyBoT conta os asteroides conhecidos de cada campo.
2. **Arquivo Pan-STARRS (imagens reais)**: lista as noites em que o Pan-STARRS1 fotografou o alvo várias vezes (PS1 DR2, STScI/MAST, 2009–2014), confere a cobertura de cada imagem e escolhe o melhor recorte. **Procurar um asteroide no arquivo** (precovery) acha as imagens antigas em que um asteroide aparece.
3. **Telescópio virtual**: simula a observação com o telescópio escolhido (Pan-STARRS 1,8 m, ZTF, Las Cumbres 1 m e 0,4 m, telescópio escolar de 20 cm ou personalizado), com estrelas do Gaia DR3, asteroides reais nas posições do instante (SkyBoT), seeing, ruído, brilho do céu e magnitude limite. Pode ter objetos-surpresa, e o pacote vem com gabarito.
4. **Meu telescópio**: plano de observação para um telescópio de verdade (horários, sequência, asteroides previstos e checklist).
5. **Pacote**: prévia em blink, conferência e dois destinos: **Analisar no Astrometry** (abre o Astrometry em outra aba com o pacote carregado) ou **Baixar ZIP** com os FITS.

Tema claro (padrão) e escuro, 6 idiomas (PT, EN, ES, FR, DE, ZH) e tela cheia.

## Regras das campanhas

Imagens simuladas nunca são reportadas. Nas campanhas IASC, as equipes medem os pacotes oficiais e enviam o relatório só pelo site da IASC.

## Créditos

Imagens de arquivo: Pan-STARRS1 Surveys (PS1) e o arquivo público do PS1 no STScI/MAST. Efemérides e objetos conhecidos: IMCCE (Miriade, SkyBoT). Nomes de objetos: CDS (Sesame). Estrelas: ESA/Gaia DR3 via CDS/VizieR.

## Como funciona por dentro

HTML, CSS e JavaScript puros, sem servidor próprio. Os módulos do céu (`js/sky.js`) e do observatório (`js/observatory.js`) geram os pacotes; `js/handoff.js` entrega o pacote ao Astrometry pelo IndexedDB do navegador (os dois sites estão em `aniramanin.github.io`).
