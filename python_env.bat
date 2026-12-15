@echo off
TITLE Terminal de Desarrollo ESP32 - MicroPython
SETLOCAL

:: 1. Saneamiento: Eliminamos el rastro de TINA 15 para esta sesión
SET "PYTHONHOME="
SET "PYTHONPATH="

:: 2. Configuración de rutas de MSYS2 UCRT64
:: Agregamos las carpetas de MSYS2 al PATH de esta ventana para que 'python' y 'esptool.py' funcionen directamente
SET "MSYS_PATH=C:\msys64\ucrt64\bin"
SET "PATH=%MSYS_PATH%;%PATH%"

:: 3. Verificación de entorno
cls
echo ===================================================
echo   ENTORNO ESP32 ACTIVADO (Aislamiento TINA OK)
echo ===================================================
echo.
python -m esptool version
echo.
echo ---------------------------------------------------
echo Sugerencia: Use 'python -m esptool --port COMx chip-id'
echo para verificar la conexion con su placa.
echo ---------------------------------------------------
echo.

:: Mantenemos la terminal abierta
cmd /k