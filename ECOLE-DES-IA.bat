@echo off
setlocal DisableDelayedExpansion
title Ecole des IA
cd /d "%~dp0"
if not exist "%~dp0lancer.js" goto pas_dezippe
if not exist "%~dp0outils\ouvriers.js" goto pas_dezippe

set "NODE=node.exe"
where node.exe >nul 2>nul
if not errorlevel 1 goto version
set "NODE=%ProgramFiles%\nodejs\node.exe"
if exist "%NODE%" goto version
goto pas_node

:version
"%NODE%" -e "process.exit(parseInt(process.versions.node, 10) < 18 ? 9 : 0)"
if errorlevel 1 goto vieux_node
set "SUITE="

:lancer
"%NODE%" "%~dp0lancer.js" %* %SUITE%
set "CODE=%ERRORLEVEL%"
if "%CODE%"=="0" goto fin
if "%CODE%"=="3" goto relancer
echo.
echo L'ecole s'est arretee (code %CODE%). Lis le message ci-dessus.
echo Le detail est dans le fichier journal.txt de ce dossier.
goto attendre

:relancer
echo.
echo Je relance l'ecole toute seule dans 5 secondes...
ping -n 6 127.0.0.1 >nul
set "SUITE=--sans-navigateur"
goto lancer

:pas_dezippe
echo Il manque des fichiers a cote de ce lanceur.
echo.
echo Si tu l'as ouvert depuis le zip : fais clic droit sur le zip, Extraire tout,
echo mets le dossier ecole-des-ia a cote du dossier ia-joueur, puis relance.
goto attendre

:pas_node
echo Node.js est introuvable.
echo Installe-le depuis https://nodejs.org (bouton LTS), puis relance.
goto attendre

:vieux_node
echo Ta version de Node.js est trop vieille ou ne marche pas (il faut la 18 ou plus) :
"%NODE%" --version
echo Installe la derniere depuis https://nodejs.org (bouton LTS), puis relance.
goto attendre

:attendre
echo.
pause
exit /b 1

:fin
ping -n 4 127.0.0.1 >nul
exit /b 0
