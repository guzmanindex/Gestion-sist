let motorBaseDatos = null;
let moduloEstructuraSQL = null;
let identificadorCursoArrastrado = null;

let modalSeguridad = null;
let modalCurso = null;
let modalSalon = null;

const criteriosBusqueda = {
    turno: 'Matutino',
    grado: '1°'
};

//promesa SQLite
async function arrancarAplicacion() {
    try {
        moduloEstructuraSQL = await initSqlJs({
            locateFile: archivo => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${archivo}`
        });

        const copiaSeguridad = localStorage.getItem('salones_relacional_bd');
        //por si acaso hacer copia seguridad en el bd sqlite
        if (copiaSeguridad) {
            const datosBinarios = Uint8Array.from(atob(copiaSeguridad), caracter => caracter.charCodeAt(0));
            motorBaseDatos = new moduloEstructuraSQL.Database(datosBinarios);
        } else {
            motorBaseDatos = new moduloEstructuraSQL.Database();
            //si no tiene nada, se inyecta los ya creados por defecto
            crearEsquemaEstructural();
            inyectarDatosSemilla();
        }

        //solo para que si hay una bdd vieja, se actualice con el arbol de credenciales
        crearEsquemaEstructural();
        asegurarCredencialesAdmin();
//////////////
        inicializarComponentesModales();
        vincularEventosInterfaz();
        actualizarVistasDashboard();

    } catch (error) {
        console.error("Fallo la carga del motor SQL:", error);
    }
}

function crearEsquemaEstructural() {
    motorBaseDatos.run(`
        CREATE TABLE IF NOT EXISTS credenciales (
            usuario TEXT PRIMARY KEY,
            clave TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS salones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL UNIQUE
        );
        CREATE TABLE IF NOT EXISTS cursos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nombre TEXT NOT NULL,
            turno TEXT NOT NULL,
            grado TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS asignaciones (
            id_salon INTEGER PRIMARY KEY,
            id_curso INTEGER UNIQUE,
            FOREIGN KEY(id_salon) REFERENCES salones(id) ON DELETE CASCADE,
            FOREIGN KEY(id_curso) REFERENCES cursos(id) ON DELETE CASCADE
        );
    `);
}

function asegurarCredencialesAdmin() {
    //mete las credenciales, solo si no estan
    motorBaseDatos.run("INSERT OR IGNORE INTO credenciales (usuario, clave) VALUES (?, ?);", ['admin', '1234']);
    salvarEstadoBaseDatos();
}

function inyectarDatosSemilla() {
    const salonesIniciales = ['salon 8', 'salon 1', 'salon 11', 'salon 17', 'salon 16', 'salon 12', 'Laboratorio', 'Biblioteca'];
    salonesIniciales.forEach(nombre => {
        motorBaseDatos.run("INSERT OR IGNORE INTO salones (nombre) VALUES (?);", [nombre]);
    });

    const turnos = ['Matutino', 'Vespertino', 'Intermedio', 'Nocturno'];
    const grados = ['1°', '2°', '3°'];
    const secciones = ['A', 'B'];

    turnos.forEach(turno => {
        grados.forEach(grado => {
            secciones.forEach(seccion => {
                const nombreCurso = `${grado} ${turno} ${seccion}`;
                motorBaseDatos.run("INSERT INTO cursos (nombre, turno, grado) VALUES (?, ?, ?);", [nombreCurso, turno, grado]);
            });
        });
    });
}

function salvarEstadoBaseDatos() {
    const volcadoBinario = motorBaseDatos.export();
    let cadenaBinaria = "";
    for (let i = 0; i < volcadoBinario.length; i++) {
        cadenaBinaria += String.fromCharCode(volcadoBinario[i]);
    }
    localStorage.setItem('salones_relacional_bd', btoa(cadenaBinaria));
}

function exportarArchivoSQLite() {
    const binarioMapeado = motorBaseDatos.export();
    const contenedorBlob = new Blob([binarioMapeado], { type: "application/x-sqlite3" });

    const enlaceDescarga = document.createElement('a');
    enlaceDescarga.href = URL.createObjectURL(contenedorBlob);
    enlaceDescarga.download = "gestion_salones.db";
    document.body.appendChild(enlaceDescarga);
    enlaceDescarga.click();
    document.body.removeChild(enlaceDescarga);
}

function importarArchivoSQLite(evento) {
    const archivoCargado = evento.target.files[0];
    if (!archivoCargado) return;

    const lectorArchivos = new FileReader();
    lectorArchivos.onload = function(e) {
        try {
            const bufferArray = new Uint8Array(e.target.result);
            const nuevaBD = new moduloEstructuraSQL.Database(bufferArray);

            const pruebaVerificacion = nuevaBD.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='credenciales';");
            const estructuraValida = pruebaVerificacion.step();
            pruebaVerificacion.free();

            if (!estructuraValida) {
                alert("el archivo no sirve en el sistema");
                return;
            }

            motorBaseDatos = nuevaBD;
            salvarEstadoBaseDatos();
            renderTablasAdministrativas();
            alert("importada con exito");
        } catch (err) {
            alert("error al procesar el archivo SQL binario.");
            console.error(err);
        }
    };
    lectorArchivos.readAsArrayBuffer(archivoCargado);
}

function consultarRegistros(instruccionSQL, parametros = []) {
    const declaracionPrep = motorBaseDatos.prepare(instruccionSQL);
    declaracionPrep.bind(parametros);
    const coleccion = [];
    while (declaracionPrep.step()) {
        coleccion.push(declaracionPrep.getAsObject());
    }
    declaracionPrep.free();
    return coleccion;
}

function inicializarComponentesModales() {
    modalSeguridad = new bootstrap.Modal(document.getElementById('modal-autenticacion'));
    modalCurso = new bootstrap.Modal(document.getElementById('modal-curso-formulario'));
    modalSalon = new bootstrap.Modal(document.getElementById('modal-salon-formulario'));
}

function actualizarVistasDashboard() {
    renderizarSeccionSalones();
    renderizarSeccionCursosDisponibles();
}

function renderizarSeccionSalones() {
    const contenedor = document.getElementById('lista-salones');
    if(!contenedor) return;
    contenedor.innerHTML = '';

    const aulas = consultarRegistros(`
        SELECT s.id, s.nombre, a.id_curso, c.nombre AS nombre_curso
        FROM salones s
        LEFT JOIN asignaciones a ON s.id = a.id_salon
        LEFT JOIN cursos c ON a.id_curso = c.id
        ORDER BY s.id ASC
    `);

    aulas.forEach(aula => {
        const celdaVisual = document.createElement('div');
        celdaVisual.className = 'tarjeta-elemento p-3 mb-3 shadow-sm';

        let representacionAsignado = `<span class="texto-vacio-aviso">disponible</span>`;
        if (aula.id_curso) {
            representacionAsignado = `
                <div class="bloque-asignado">
                    <span class="d-flex align-items-center gap-2 small fw-bold">
                        <span class="material-symbols-outlined fs-5">menu_book</span>${aula.nombre_curso}
                    </span>
                    <button class="btn-quitar-asignacion" onclick="cancelarAsignacionAula(${aula.id})" title="Liberar">
                        <span class="material-symbols-outlined fs-6">close</span>
                    </button>
                </div>
            `;
        }

        celdaVisual.innerHTML = `
            <div class="d-flex align-items-center gap-2 mb-2">
                <span class="material-symbols-outlined text-muted fs-5">meeting_room</span>
                <h5 class="m-0 font-playfair fs-5 fw-bold">${aula.nombre}</h5>
            </div>
            <div class="espacio-receptor p-2"
                 data-salon-id="${aula.id}"
                 data-ocupado="${aula.id_curso ? 'si' : 'no'}"
                 ondragover="procesarArrastreSobre(event)"
                 ondragleave="procesarArrastreFuera(event)"
                 ondrop="procesarSoltarElemento(event)">
                 ${representacionAsignado}
            </div>
        `;
        contenedor.appendChild(celdaVisual);
    });

    const totalSalonesE = document.getElementById('total-salones');
    if(totalSalonesE) totalSalonesE.textContent = aulas.length;
}

function renderizarSeccionCursosDisponibles() {
    const contenedor = document.getElementById('lista-cursos');
    if(!contenedor) return;
    contenedor.innerHTML = '';

    const cursosLibres = consultarRegistros(`
        SELECT id, nombre FROM cursos
        WHERE turno = ? AND grado = ? AND id NOT IN (SELECT id_curso FROM asignaciones WHERE id_curso IS NOT NULL)
    `, [criteriosBusqueda.turno, criteriosBusqueda.grado]);

    cursosLibres.forEach(curso => {
        const columna = document.createElement('div');
        columna.className = 'col-6';
        columna.innerHTML = `
            <div class="tarjeta-elemento p-3 h-100 curso-movible shadow-sm"
                 draggable="true"
                 data-curso-id="${curso.id}">
                <div class="d-flex align-items-center gap-2">
                    <span class="material-symbols-outlined fs-5">menu_book</span>
                    <h6 class="m-0 fw-bold small">${curso.nombre}</h6>
                </div>
            </div>
        `;

        const tarjetaDrag = columna.querySelector('.curso-movible');
        tarjetaDrag.addEventListener('dragstart', iniciarProcesoDrag);
        tarjetaDrag.addEventListener('dragend', finalizarProcesoDrag);

        contenedor.appendChild(columna);
    });

    const totalCursosE = document.getElementById('total-cursos');
    if(totalCursosE) totalCursosE.textContent = cursosLibres.length;
}

function iniciarProcesoDrag(evento) {
    identificadorCursoArrastrado = evento.currentTarget.getAttribute('data-curso-id');
    evento.currentTarget.classList.add('arrastrando');
    evento.dataTransfer.effectAllowed = 'move';
}

function finalizarProcesoDrag(evento) {
    evento.currentTarget.classList.remove('arrastrando');
    document.querySelectorAll('.espacio-receptor').forEach(zona => {
        zona.classList.remove('receptor-valido', 'receptor-invalido');
    });
    identificadorCursoArrastrado = null;
}

function procesarArrastreSobre(evento) {
    evento.preventDefault();
    const areaSoltar = evento.currentTarget;
    if (areaSoltar.getAttribute('data-ocupado') === 'si') {
        areaSoltar.classList.add('receptor-invalido');
    } else {
        areaSoltar.classList.add('receptor-valido');
    }
}

function procesarArrastreFuera(evento) {
    evento.currentTarget.classList.remove('receptor-valido', 'receptor-invalido');
}

function procesarSoltarElemento(evento) {
    evento.preventDefault();
    const areaSoltar = evento.currentTarget;
    areaSoltar.classList.remove('receptor-valido', 'receptor-invalido');

    const esOcupado = areaSoltar.getAttribute('data-ocupado') === 'si';
    const idSalon = areaSoltar.getAttribute('data-salon-id');

    if (esOcupado || !identificadorCursoArrastrado) return;

    motorBaseDatos.run("INSERT OR REPLACE INTO asignaciones (id_salon, id_curso) VALUES (?, ?);", [idSalon, identificadorCursoArrastrado]);
    salvarEstadoBaseDatos();
    actualizarVistasDashboard();
}

function cancelarAsignacionAula(idSalon) {
    motorBaseDatos.run("DELETE FROM asignaciones WHERE id_salon = ?;", [idSalon]);
    salvarEstadoBaseDatos();
    actualizarVistasDashboard();
}

function vincularEventosInterfaz() {
    document.querySelectorAll('#filtros-turno .btn-filtro').forEach(boton => {
        boton.addEventListener('click', (evento) => {
            document.querySelectorAll('#filtros-turno .btn-filtro').forEach(b => b.classList.remove('activo'));
            evento.currentTarget.classList.add('activo');
            criteriosBusqueda.turno = evento.currentTarget.getAttribute('data-turno');
            renderizarSeccionCursosDisponibles();
        });
    });

    document.querySelectorAll('#filtros-grado .btn-filtro').forEach(boton => {
        boton.addEventListener('click', (evento) => {
            document.querySelectorAll('#filtros-grado .btn-filtro').forEach(b => b.classList.remove('activo'));
            evento.currentTarget.classList.add('activo');
            criteriosBusqueda.grado = evento.currentTarget.getAttribute('data-grado');
            renderizarSeccionCursosDisponibles();
        });
    });

    const btnSeguridad = document.getElementById('btn-seguridad');
    if(btnSeguridad) {
        btnSeguridad.addEventListener('click', () => {
            document.getElementById('usuario-seguridad').value = '';
            document.getElementById('clave-seguridad').value = '';
            modalSeguridad.show();
        });
    }

    const btnConfirmarIngreso = document.getElementById('btn-confirmar-ingreso');
    if(btnConfirmarIngreso) {
        btnConfirmarIngreso.addEventListener('click', () => {
            const userInput = document.getElementById('usuario-seguridad').value;
            const passwordInput = document.getElementById('clave-seguridad').value;

            const resultadoUsuario = consultarRegistros(
                "SELECT * FROM credenciales WHERE usuario = ? AND clave = ?;",
                [userInput, passwordInput]
            );

            if (resultadoUsuario.length > 0) {
                modalSeguridad.hide();
                conmutarVistasAplicacion(true);
            } else {
                alert('Credenciales administrativas incorrectas. Intenta de nuevo.');
            }
        });
    }

    const btnCerrarAdmin = document.getElementById('btn-cerrar-admin');
    if(btnCerrarAdmin) {
        btnCerrarAdmin.addEventListener('click', () => {
            conmutarVistasAplicacion(false);
            actualizarVistasDashboard();
        });
    }

    const btnExportar = document.getElementById('btn-exportar-db');
    if(btnExportar) btnExportar.addEventListener('click', exportarArchivoSQLite);

    const inputImportar = document.getElementById('input-importar-db');
    if(inputImportar) inputImportar.addEventListener('change', importarArchivoSQLite);

    const formCurso = document.getElementById('formulario-curso');
    if(formCurso) formCurso.addEventListener('submit', guardarFormularioCurso);

    const formSalon = document.getElementById('formulario-salon');
    if(formSalon) formSalon.addEventListener('submit', guardarFormularioSalon);
}

function conmutarVistasAplicacion(mostrarAdmin) {
    if (mostrarAdmin) {
        document.getElementById('vista-principal').classList.add('d-none');
        document.getElementById('vista-administrador').classList.remove('d-none');
        renderTablasAdministrativas();
    } else {
        document.getElementById('vista-administrador').classList.add('d-none');
        document.getElementById('vista-principal').classList.remove('d-none');
    }
}

function renderTablasAdministrativas() {
    renderizarTablaAdminCursos();
    renderizarTablaAdminSalones();
}

function renderizarTablaAdminCursos() {
    const cuerpoTabla = document.getElementById('tabla-admin-cursos');
    if(!cuerpoTabla) return;
    cuerpoTabla.innerHTML = '';
    const cursos = consultarRegistros("SELECT * FROM cursos ORDER BY turno ASC, grado ASC, nombre ASC");

    cursos.forEach(curso => {
        const fila = document.createElement('tr');
        fila.innerHTML = `
            <td class="fw-bold">${curso.nombre}</td>
            <td>${curso.turno}</td>
            <td><span class="badge bg-dark">${curso.grado}</span></td>
            <td class="text-end">
                <button class="btn btn-sm btn-light me-1" onclick="editarCursoExistente(${curso.id})"><span class="material-symbols-outlined fs-6 pt-1">edit</span></button>
                <button class="btn btn-sm btn-danger" onclick="eliminarCursoExistente(${curso.id})"><span class="material-symbols-outlined fs-6 pt-1">delete</span></button>
            </td>
        `;
        cuerpoTabla.appendChild(fila);
    });
}

function renderizarTablaAdminSalones() {
    const cuerpoTabla = document.getElementById('tabla-admin-salones');
    if(!cuerpoTabla) return;
    cuerpoTabla.innerHTML = '';
    const salones = consultarRegistros("SELECT * FROM salones ORDER BY id ASC");

    salones.forEach(salon => {
        const fila = document.createElement('tr');
        fila.innerHTML = `
            <td class="font-numeros text-muted">${salon.id}</td>
            <td class="fw-bold">${salon.nombre}</td>
            <td class="text-end">
                <button class="btn btn-sm btn-light me-1" onclick="editarSalonExistente(${salon.id})"><span class="material-symbols-outlined fs-6 pt-1">edit</span></button>
                <button class="btn btn-sm btn-danger" onclick="eliminarSalonExistente(${salon.id})"><span class="material-symbols-outlined fs-6 pt-1">delete</span></button>
            </td>
        `;
        cuerpoTabla.appendChild(fila);
    });
}

function abrirModalCurso() {
    document.getElementById('formulario-curso').reset();
    document.getElementById('curso-id').value = '';
    document.getElementById('titulo-modal-curso').textContent = "Registrar Nuevo Curso";
    modalCurso.show();
}

function editarCursoExistente(id) {
    const curso = consultarRegistros("SELECT * FROM cursos WHERE id = ?;", [id])[0];
    if (!curso) return;

    document.getElementById('curso-id').value = curso.id;
    document.getElementById('curso-nombre').value = curso.nombre;
    document.getElementById('curso-turno').value = curso.turno;
    document.getElementById('curso-grado').value = curso.grado;

    document.getElementById('titulo-modal-curso').textContent = "Modificar Curso";
    modalCurso.show();
}

function guardarFormularioCurso(evento) {
    evento.preventDefault();
    const id = document.getElementById('curso-id').value;
    const nombre = document.getElementById('curso-nombre').value;
    const turno = document.getElementById('curso-turno').value;
    const grado = document.getElementById('curso-grado').value;

    if (id) {
        motorBaseDatos.run("UPDATE cursos SET nombre = ?, turno = ?, grado = ? WHERE id = ?;", [nombre, turno, grado, id]);
    } else {
        motorBaseDatos.run("INSERT INTO cursos (nombre, turno, grado) VALUES (?, ?, ?);", [nombre, turno, grado]);
    }

    salvarEstadoBaseDatos();
    modalCurso.hide();
    renderizarTablaAdminCursos();
}

function eliminarCursoExistente(id) {
    if (!confirm("¿Deseas eliminar permanentemente este curso del sistema?")) return;
    motorBaseDatos.run("DELETE FROM asignaciones WHERE id_curso = ?;", [id]);
    motorBaseDatos.run("DELETE FROM cursos WHERE id = ?;", [id]);
    salvarEstadoBaseDatos();
    renderTablasAdministrativas();
}

function abrirModalSalon() {
    document.getElementById('formulario-salon').reset();
    document.getElementById('salon-id').value = '';
    document.getElementById('titulo-modal-salon').textContent = "Registrar Nuevo Salón";
    modalSalon.show();
}

function editarSalonExistente(id) {
    const salon = consultarRegistros("SELECT * FROM salones WHERE id = ?;", [id])[0];
    if (!salon) return;

    document.getElementById('salon-id').value = salon.id;
    document.getElementById('salon-nombre').value = salon.nombre;
    document.getElementById('titulo-modal-salon').textContent = "Modificar Salón";
    modalSalon.show();
}

function guardarFormularioSalon(evento) {
    evento.preventDefault();
    const id = document.getElementById('salon-id').value;
    const nombre = document.getElementById('salon-nombre').value;

    if (id) {
        motorBaseDatos.run("UPDATE salones SET nombre = ? WHERE id = ?;", [nombre, id]);
    } else {
        try {
            motorBaseDatos.run("INSERT INTO salones (nombre) VALUES (?);", [nombre]);
        } catch (e) {
            alert("Ya existe un salón registrado bajo ese nombre.");
            return;
        }
    }

    salvarEstadoBaseDatos();
    modalSalon.hide();
    renderizarTablaAdminSalones();
}

function eliminarSalonExistente(id) {
    if (!confirm("¿Deseas dar de baja este salón? Se desvinculará cualquier curso activo.")) return;
    motorBaseDatos.run("DELETE FROM asignaciones WHERE id_salon = ?;", [id]);
    motorBaseDatos.run("DELETE FROM salones WHERE id = ?;", [id]);
    salvarEstadoBaseDatos();
    renderTablasAdministrativas();
}

document.addEventListener('DOMContentLoaded', arrancarAplicacion);